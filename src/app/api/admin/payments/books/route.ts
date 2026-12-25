import {NextRequest,NextResponse} from 'next/server'
import {z} from 'zod'
import {requireAdminApiPermission} from '@/lib/admin-api-auth'
import {createAdminClient} from '@/lib/supabase/admin'
const querySchema=z.object({page:z.coerce.number().int().min(0).max(100000).default(0),stage:z.enum(['all','pending','unshipped','packing','shipped','delivered','digital']).default('all'),q:z.string().trim().max(100).default(''),id:z.string().uuid().optional(),status:z.enum(['','pending','completed']).optional()})
export async function GET(request:NextRequest){
 const auth=await requireAdminApiPermission('payments');if(auth.error)return auth.error
 const input=querySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
 if(!input.success)return NextResponse.json({error:'Bộ lọc đơn sách không hợp lệ.'},{status:400})
 const {page,stage,id:orderId,status}=input.data
 const db=createAdminClient()
 let query=db.from('book_orders').select('*',{count:'exact'}).order('created_at',{ascending:false}).range(orderId?0:page*20,orderId?19:page*20+19)
 if(orderId)query=query.eq('id',orderId)
 else{
  if(status)query=query.eq('payment_status',status)
  if(stage==='pending')query=query.eq('payment_status','pending')
  if(stage==='unshipped')query=query.eq('kind','physical').eq('payment_status','completed').in('delivery_status',['new','packing'])
  if(['packing','shipped','delivered'].includes(stage))query=query.eq('kind','physical').eq('payment_status','completed').eq('delivery_status',stage)
  if(stage==='digital')query=query.eq('kind','digital').eq('payment_status','completed')
  const term=input.data.q.replace(/[^\p{L}\p{N}\s+@.-]/gu,' ').replace(/\s+/g,' ').trim()
  if(term)query=query.or(['book_title','recipient_name','phone','transaction_code'].map(field=>`${field}.ilike.%${term}%`).join(','))
 }
 const [orders,summary,events]=await Promise.all([query,db.rpc('book_order_dashboard'),orderId?db.from('book_order_events').select('*').eq('order_id',orderId).order('created_at',{ascending:false}).limit(30):Promise.resolve({data:[],error:null})])
 if(orders.error||summary.error||events.error)return NextResponse.json({error:'Chưa tải được quản trị đơn sách. Cần chạy SQL 202611280003_book_order_management.sql.'},{status:503})
 const ids=[...new Set([...(orders.data??[]).map(o=>o.user_id),...(events.data??[]).map(e=>e.actor_id)])]
 const profiles=ids.length?await db.from('profiles').select('id,full_name').in('id',ids):{data:[]}
 const names=new Map((profiles.data??[]).map(p=>[p.id,p.full_name]))
 return NextResponse.json({orders:orders.data?.map(o=>({...o,user_name:names.get(o.user_id)??o.user_id})),count:orders.count,summary:summary.data,events:events.data?.map(e=>({...e,actor_name:names.get(e.actor_id)??'Nhân viên'}))},{headers:{'Cache-Control':'private, no-store'}})
}
export async function PATCH(request:NextRequest){
 const auth=await requireAdminApiPermission('payments');if(auth.error)return auth.error
 const status=z.enum(['new','packing','shipped','delivered'])
 const parsed=z.object({id:z.string().uuid(),delivery_status:status,previous_status:status,tracking_code:z.string().trim().max(120)}).safeParse(await request.json().catch(()=>null))
 if(!parsed.success)return NextResponse.json({error:'Thông tin không hợp lệ'},{status:400})
 const p=parsed.data
 const {error}=await createAdminClient().rpc('update_book_delivery',{p_actor:auth.user.id,p_id:p.id,p_status:p.delivery_status,p_tracking:p.tracking_code,p_previous:p.previous_status})
 return error?NextResponse.json({error:error.code==='PGRST202'?'Cần cập nhật SQL quản trị đơn sách.':error.message},{status:409}):NextResponse.json({success:true})
}
