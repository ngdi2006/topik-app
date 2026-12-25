import QRCode from 'qrcode'

// VietQR/NAPAS fields here contain ASCII only, so length equals byte length.
function field(id: string, value: string) {
    if (value.length > 99) throw new Error('VietQR field too long')
    return id + String(value.length).padStart(2, '0') + value
}

function crc16(text: string) {
    let crc = 0xffff
    for (const ch of text) {
        crc ^= ch.charCodeAt(0) << 8
        for (let bit = 0; bit < 8; bit++) {
            crc = ((crc << 1) ^ ((crc & 0x8000) ? 0x1021 : 0)) & 0xffff
        }
    }
    return crc.toString(16).toUpperCase().padStart(4, '0')
}

export function vietQrPayload(amount: number, code: string, bank: {bankId:string;accountNo:string}) {
    if (!Number.isSafeInteger(amount) || amount <= 0 || !/^[A-Z0-9]{1,80}$/.test(code) ||
        !/^\d{6}$/.test(bank.bankId) || !/^[a-zA-Z0-9]{1,32}$/.test(bank.accountNo)) {
        throw new Error('Invalid VietQR payment details')
    }
    const receiver = field('00', bank.bankId) + field('01', bank.accountNo)
    const transfer = field('00', 'A000000727') + field('01', receiver) + field('02', 'QRIBFTTA')
    const body = '000201010212' + field('38', transfer) + '5303704' + field('54', String(amount))
        + '5802VN' + field('62', field('08', code)) + '6304'
    return body + crc16(body)
}

export function generateBankQR(amount: number, code: string, bank: {bankId:string;accountNo:string}) {
    return QRCode.toDataURL(vietQrPayload(amount, code, bank), {
        type: 'image/png', errorCorrectionLevel: 'M', margin: 4, scale: 8
    })
}
