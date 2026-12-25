const BANK_CODES: Record<string, string> = {
    'MB': '970422',
    'VCB': '970436',
    'TCB': '970407',
    'ACB': '970416',
    'BIDV': '970418',
    'VPB': '970432',
    'TPB': '970423',
    'STB': '970403',
    'HDB': '970437',
    'MSB': '970426',
    'SHB': '970443',
    'VIB': '970441',
    'VIETINBANK': '970415',
    'OCB': '970448',
    'KIENLONGBANK': '970452',
    'SACOMBANK': '970403',
}

const BANK_NAMES: Record<string, string> = {
    'MB': 'MB Bank',
    'VCB': 'Vietcombank',
    'TCB': 'Techcombank',
    'ACB': 'ACB',
    'BIDV': 'BIDV',
    'VPB': 'VPBank',
    'TPB': 'TPBank',
    'VIETINBANK': 'VietinBank',
    'MSB': 'MSB',
    'OCB': 'OCB',
}

export function getBankConfig() {
    const mode = process.env.SEPAY_RECEIVER?.trim() || 'business'
    if (mode !== 'legacy') {
        const va = process.env.SEPAY_BUSINESS_VA?.trim()
        if (mode !== 'business' || !va || !/^[A-Z0-9]{6,32}$/.test(va) ||
            va === '22285888' || !process.env.SEPAY_WEBHOOK_SECRET?.trim()) {
            throw new Error('Incomplete SePay business configuration')
        }
        return {
            bankCode: 'VIETINBANK', bankId: '970415', bankName: 'VietinBank',
            mainAccount: '22285888', accountNo: va,
            accountName: 'CONG TY CP KET NOI TRI THUC TRE'
        }
    }
    return legacyBankConfig()
}

export function legacyBankConfig() {
    const bankCode = process.env.SEPAY_BANK_CODE?.trim().toUpperCase()
    const bankBin = process.env.SEPAY_BANK_BIN?.trim()
    const accountNo = process.env.SEPAY_ACCOUNT_NUMBER?.trim()
    const accountName = process.env.SEPAY_ACCOUNT_NAME?.trim()

    if ((!bankCode && !bankBin) || !accountNo || !accountName) {
        throw new Error('Missing SePay bank configuration')
    }

    const bankId = bankBin || BANK_CODES[bankCode || '']
    if (!bankId) {
        throw new Error(`Unsupported SePay bank code: ${bankCode}`)
    }

    return {
        bankCode: bankCode || bankId,
        bankId,
        bankName: bankCode ? (BANK_NAMES[bankCode] || bankCode) : bankId,
        mainAccount: accountNo,
        accountNo,
        accountName
    }
}

export function generateBankQR(amount: number, transactionCode: string, bankConfig: Pick<ReturnType<typeof getBankConfig>, 'bankId' | 'accountNo' | 'accountName'>) {
    const accountName = encodeURIComponent(bankConfig.accountName)

    return `https://img.vietqr.io/image/${bankConfig.bankId}-${bankConfig.accountNo}-compact2.png?amount=${amount}&addInfo=${transactionCode}&accountName=${accountName}`
}
