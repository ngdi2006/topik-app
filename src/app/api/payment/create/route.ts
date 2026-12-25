import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { NextRequest, NextResponse } from 'next/server'

import { getBankConfig } from '@/lib/sepay-bank'
import { generateBankQR } from '@/lib/vietqr'


export async function POST(request: NextRequest) {
    try {
        const supabase = await createClient()

        const { data: { user }, error: authError } = await supabase.auth.getUser()
        if (authError || !user) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        }

        const body = await request.json()
        const { package_id } = body

        if (!package_id) {
            return NextResponse.json({ error: 'Package ID is required' }, { status: 400 })
        }

        // Get package details
        const { data: pkg, error: pkgError } = await supabase
            .from('payment_packages')
            .select('*')
            .eq('id', package_id)
            .eq('is_active', true)
            .single()

        if (pkgError || !pkg) {
            return NextResponse.json({ error: 'Package not found' }, { status: 404 })
        }

        const bankConfig = getBankConfig()

        // Generate unique transaction code (must start with SEVQR for VietinBank API)
        const transactionCode = `SEVQR${crypto.randomUUID().replaceAll('-', '').slice(0, 10).toUpperCase()}`

        // Generate QR code
        const qrCodeUrl = await generateBankQR(pkg.price_vnd, transactionCode, bankConfig)

        // Create transaction record
        const { data: transaction, error: txError } = await createAdminClient()
            .from('payment_transactions')
            .insert({
                user_id: user.id,
                package_id: pkg.id,
                transaction_code: transactionCode,
                amount_vnd: pkg.price_vnd,
                credits_purchased: pkg.credits,
                receiver_account: bankConfig.accountNo, receiver_bin: bankConfig.bankId,
                payment_method: 'bank_transfer',
                payment_status: 'pending',
                qr_code_url: qrCodeUrl
            })
            .select()
            .single()

        if (txError) throw txError

        return NextResponse.json({
            transaction,
            qr_code_url: qrCodeUrl,
            bank_info: {
                bank_name: bankConfig.bankName,
                account_no: bankConfig.accountNo,
                account_name: bankConfig.accountName,
                amount: pkg.price_vnd,
                content: transactionCode
            }
        })
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Failed to create payment'
        console.error('Error creating payment:', error)
        return NextResponse.json(
            { error: message },
            { status: 500 }
        )
    }
}
