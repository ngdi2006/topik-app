-- Apply after exam payments, SePay logs, interview subscriptions and book shop.
begin;
alter table public.payment_transactions
  add column if not exists receiver_account text,
  add column if not exists receiver_bin text;
-- The server creates the price, entitlement and receiver snapshot together.
drop policy if exists "Users can create own transactions" on public.payment_transactions;
revoke insert, update, delete on public.payment_transactions from public,anon,authenticated;
grant insert,update,select on public.payment_transactions to service_role;
revoke insert,update,delete on public.user_exam_credits from public,anon,authenticated;
grant insert,update,delete,select on public.user_exam_credits to service_role;
revoke execute on function public.increment_user_credits(uuid,int),
 public.grant_interview_access(uuid,uuid,int,text,uuid,text) from public,anon,authenticated;
grant execute on function public.increment_user_credits(uuid,int),
 public.grant_interview_access(uuid,uuid,int,text,uuid,text) to service_role;

alter table public.sepay_webhook_logs add column if not exists sub_account text,
 add column if not exists product text, add column if not exists learner_id uuid;
grant select,insert,update on public.sepay_webhook_logs to service_role;
alter table public.sepay_webhook_logs alter column amount_in type bigint;
create table if not exists public.sepay_receipts (
  event_id text primary key, transaction_code text unique not null,
  amount_vnd bigint not null check(amount_vnd>0), received_at timestamptz not null default now()
);
alter table public.sepay_receipts enable row level security;
revoke all on public.sepay_receipts from public,anon,authenticated;
grant select on public.sepay_receipts to service_role;
insert into public.sepay_receipts(event_id,transaction_code,amount_vnd,received_at)
 select sepay_id,transaction_code,amount_vnd,coalesce(paid_at,created_at)
 from public.book_orders where payment_status='completed' and sepay_id is not null
 on conflict do nothing;
insert into public.sepay_receipts(event_id,transaction_code,amount_vnd,received_at)
 select sepay_id,transaction_code,amount_in,created_at from public.sepay_webhook_logs
 where status='completed' and coalesce(message,'') not like '[MANUAL_RECONCILED]%' and sepay_id is not null and transaction_code is not null and amount_in>0
 order by created_at on conflict do nothing;

create or replace function public.settle_sepay_order(
 p_code text, p_event text, p_amount bigint, p_account text, p_bin text,
 p_admin uuid default null, p_note text default null
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 t public.payment_transactions%rowtype;
 b public.book_orders%rowtype;
 expected bigint; account text; bin text; state text; learner uuid; product text;
 result jsonb; prior text;
begin
 if p_code like 'SEVQRBOOK%' then
   if p_admin is not null then raise exception 'Book requires a bank event'; end if;
   select * into b from public.book_orders where transaction_code=p_code for update;
   expected:=b.amount_vnd; account:=b.bank_account; bin:=b.bank_id;
   learner:=b.user_id; state:=b.payment_status; product:=b.kind;
 else
   select * into t from public.payment_transactions where transaction_code=p_code for update;
   expected:=t.amount_vnd; account:=t.receiver_account; bin:=t.receiver_bin;
   learner:=t.user_id; state:=t.payment_status; product:=t.product_type;
 end if;
 if learner is null then return '{"status":"transaction_not_found"}'; end if;
 result:=jsonb_build_object('transaction_id',t.id,'learner',learner,'product',product);
 if p_admin is null then
   if nullif(trim(p_event),'') is null or p_event='0' or account is null or bin is null
      or account is distinct from p_account or bin is distinct from p_bin then
     return result || '{"status":"receiver_review"}'::jsonb;
   end if;
   if expected is distinct from p_amount or expected<=0 then
     return result || '{"status":"amount_mismatch"}'::jsonb;
   end if;
   perform pg_advisory_xact_lock(hashtextextended('sepay:'||p_event,0));
   select transaction_code into prior from public.sepay_receipts where event_id=p_event;
   if found then
     return result || jsonb_build_object('status',case when prior=p_code and state='completed' then 'duplicate' else 'event_conflict' end);
   end if;
 end if;
 if state is distinct from 'pending' then return result || '{"status":"order_review"}'::jsonb; end if;
 if p_admin is null then
   insert into public.sepay_receipts(event_id,transaction_code,amount_vnd) values(p_event,p_code,expected);
 end if;
 if b.id is not null then
   perform public.complete_book_order(p_code,expected,p_event,p_account);
 else
   if product='interview_subscription' then
     if t.interview_plan_id is null or coalesce(t.duration_days_snapshot,0)<=0 then raise exception 'Invalid plan'; end if;
     perform pg_advisory_xact_lock(hashtextextended('interview:'||learner::text,0));
     if not exists(select from public.user_interview_entitlements where user_id=learner and notes ilike '%transaction='||t.id||'%') then
       perform public.grant_interview_access(learner,t.interview_plan_id,t.duration_days_snapshot,'sepay',p_admin,
         'SePay '||p_code||'; transaction='||t.id);
     end if;
   elsif product='exam_credit' and t.credits_purchased>0 then
     perform public.increment_user_credits(learner,t.credits_purchased);
   else raise exception 'Invalid product'; end if;
   update public.payment_transactions set payment_status='completed', verified_at=now(), verified_by=p_admin,
     activation_status='activated', notes=case when p_admin is null then 'SePay ID '||p_event else coalesce(p_note,'Admin reconciliation') end
     where id=t.id;
 end if;
 return result || '{"status":"completed"}'::jsonb;
end $$;
revoke all on function public.settle_sepay_order(text,text,bigint,text,text,uuid,text) from public,anon,authenticated;
grant execute on function public.settle_sepay_order(text,text,bigint,text,text,uuid,text) to service_role;
create or replace function public.payment_totals()
returns jsonb language sql stable security definer set search_path='' set timezone='Asia/Ho_Chi_Minh' as $$
with sales as (
 select user_id,product_type as product,amount_vnd,coalesce(verified_at,created_at) as paid
 from public.payment_transactions where payment_status='completed'
 union all
 select user_id,kind,amount_vnd,coalesce(paid_at,created_at)
 from public.book_orders where payment_status='completed'
), monthly as (
 select product,sum(amount_vnd) as amount from sales
 where paid>=date_trunc('month',now()) group by product
)
select jsonb_build_object(
 'today',coalesce(sum(amount_vnd) filter(where paid>=current_date),0),
 'month',coalesce(sum(amount_vnd) filter(where paid>=date_trunc('month',now())),0),
 'total',coalesce(sum(amount_vnd),0),
 'products',coalesce((select jsonb_object_agg(product,amount) from monthly),'{}'::jsonb),
 'revenue30',coalesce(sum(amount_vnd) filter(where paid>=now()-interval '30 days'),0),
 'orders30',count(*) filter(where paid>=now()-interval '30 days'),
 'buyers30',count(distinct user_id) filter(where paid>=now()-interval '30 days'),
 'pending',(select count(*) from public.payment_transactions where payment_status='pending')+
           (select count(*) from public.book_orders where payment_status='pending'),
 'review',(select count(distinct coalesce(sepay_id,id::text)) from public.sepay_webhook_logs l
           where amount_in>0 and status<>'completed' and not exists(
             select from public.sepay_receipts r where r.event_id=l.sepay_id and r.transaction_code=l.transaction_code)),
 'unactivated',(select count(*) from public.payment_transactions where payment_status='completed'
                and product_type='interview_subscription' and activation_status is distinct from 'activated')
) from sales
$$;
revoke all on function public.payment_totals() from public,anon,authenticated;
grant execute on function public.payment_totals() to service_role;
notify pgrst,'reload schema';
commit;
