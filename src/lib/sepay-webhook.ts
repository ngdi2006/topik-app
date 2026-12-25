import { createHmac, timingSafeEqual } from 'node:crypto'
import { getBankConfig } from './sepay-bank'

export function authenticated(headers: Headers, raw: string, now = Date.now()) {
    const secret = process.env.SEPAY_WEBHOOK_SECRET?.trim()
    if (secret) {
        const time = headers.get('x-sepay-timestamp') || ''
        const signature = headers.get('x-sepay-signature') || ''
        if (!/^\d{10}$/.test(time) || Math.abs(now / 1000 - Number(time)) > 300 ||
            !/^sha256=[a-f0-9]{64}$/i.test(signature)) return false
        const expected = createHmac('sha256', secret).update(time + '.' + raw).digest()
        return timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex'))
    }
    if (process.env.SEPAY_RECEIVER?.trim() !== 'legacy') return false
    return legacyAuthenticated(headers)
}

export function legacyAuthenticated(headers: Headers) {
    const key = process.env.SEPAY_API_KEY?.trim()
    const token = headers.get('authorization')?.match(/^(?:Apikey|Bearer) (\S+)$/i)?.[1] || headers.get('x-api-key')
    return !!key && !!token && Buffer.byteLength(token) === Buffer.byteLength(key) &&
        timingSafeEqual(Buffer.from(token), Buffer.from(key))
}

export function matchReceiver(main: string, va: string, gateway: string) {
    const bank = getBankConfig()
    if (main !== bank.mainAccount) return null
    if (bank.bankId === '970415' && gateway.trim().toLowerCase() !== 'vietinbank') return null
    if (va !== (bank.accountNo === bank.mainAccount ? '' : bank.accountNo)) return null
    return bank
}

export function paymentCode(content: string, parsed: string) {
    const codes = new Set(content.toUpperCase().match(/(?:SEVQR|TOPIK)[A-Z0-9]+/g))
    const candidate = parsed.trim().toUpperCase()
    if (/^(SEVQR|TOPIK)[A-Z0-9]+$/.test(candidate) &&
        ![...codes].some(code => code.startsWith(candidate))) codes.add(candidate)
    return codes.size === 1 ? [...codes][0] : null
}
