import { createAdminClient } from '@/lib/supabase/admin'
import { authenticated, legacyAuthenticated, matchReceiver, paymentCode } from '@/lib/sepay-webhook'
import { NextRequest, NextResponse } from 'next/server'

const messages: Record<string,string> = {
    completed: 'Đã nhận tiền và cập nhật đơn hàng.',
    duplicate: 'SePay gửi lại giao dịch đã xử lý. Không cấp quyền lần hai.',
    legacy_review: 'Tài khoản cũ. Đối soát với sao kê trước khi xử lý.',
    receiver_review: 'Cần đối soát tài khoản nhận, VA hoặc thông tin đơn cũ.',
    amount_mismatch: 'Số tiền nhận khác số tiền trên đơn.',
    transaction_not_found: 'Không tìm thấy đơn tương ứng.',
    event_conflict: 'Mã giao dịch ngân hàng đã dùng cho đơn khác.',
    order_review: 'Đơn không còn chờ thanh toán. Kiểm tra khoản tiền mới.',
    no_transaction_code: 'Thiếu mã đơn hoặc có nhiều mã khác nhau.',
    invalid_event: 'Thiếu mã giao dịch, số tiền hoặc chiều giao dịch không hợp lệ.',
    not_incoming: 'Bỏ qua giao dịch tiền ra.'
}
const ack = () => NextResponse.json({success:true})
const str = (value: unknown) => typeof value === 'string' ? value.trim() : ''

export async function POST(request: NextRequest) {
    try {
        const raw = await request.text()
        // A separate legacy URL is audit-only and cannot call the settlement RPC.
        const legacy = new URL(request.url).searchParams.get('legacy') === '1'
        const valid = legacy ? process.env.SEPAY_LEGACY_REVIEW === '1' && legacyAuthenticated(request.headers)
            : authenticated(request.headers, raw)
        if (!valid) return NextResponse.json({success:false},{status:401})
        const body = JSON.parse(raw)
        if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({success:false},{status:400})
        const db = createAdminClient()
        const main = str(body.accountNumber ?? body.account_number)
        const va = str(body.subAccount ?? body.sub_account)
        const gateway = str(body.gateway)
        const content = str(body.content ?? body.transaction_content)
        const code = paymentCode(content, str(body.code))
        const event = Number.isSafeInteger(body.id) ? String(body.id) : str(body.id)
        const amount = body.transferAmount ?? body.amount_in
        const direction = str(body.transferType).toLowerCase() ||
            (body.amount_in > 0 && !body.amount_out ? 'in' : '')
        let status = ''
        let result
        if (direction === 'out') status = 'not_incoming'
        else if (direction !== 'in' || !Number.isSafeInteger(amount) || amount <= 0 || !/^[1-9][0-9]*$/.test(event))
            status = 'invalid_event'
        else if (legacy) {
            if (!main || main !== process.env.SEPAY_ACCOUNT_NUMBER?.trim()) return NextResponse.json({success:false},{status:403})
            status = 'legacy_review'
        }
        else if (!code) status = 'no_transaction_code'
        else {
            const receiver = matchReceiver(main, va, gateway)
            if (!receiver) status = 'receiver_review'
            else {
                const {data,error} = await db.rpc('settle_sepay_order', {
                    p_code:code, p_event:event, p_amount:amount, p_account:receiver.accountNo, p_bin:receiver.bankId
                })
                if (error || !data?.status) throw new Error('Settlement failed')
                result = data
                status = data.status
            }
        }
        const persisted = status === 'duplicate' ? 'completed' :
            ['not_incoming','completed','amount_mismatch','no_transaction_code','transaction_not_found'].includes(status)
                ? status : 'error'
        const {error} = await db.from('sepay_webhook_logs').insert({
            sepay_id:event || null, gateway, transaction_date:str(body.transactionDate ?? body.transaction_date),
            account_number:main, sub_account:va || null, reference_number:str(body.referenceCode ?? body.reference_number),
            amount_in:direction !== 'out' && Number.isSafeInteger(amount) ? amount : 0, content,
            transaction_code:code, matched_transaction_id:result?.transaction_id ?? null,
            product:result?.product, learner_id:result?.learner, status:persisted, message:messages[status], payload:body
        })
        if (error) throw new Error('Audit failed')
        return ack()
    } catch (error) {
        // A retry after a committed payment can safely finish writing the audit log.
        return NextResponse.json({success:false},{status:error instanceof SyntaxError ? 400 : 503})
    }
}
