package documents

import "testing"

func TestFolioDescriptionFollowsTheLanguageOfTheDocument(t *testing.T) {
	cases := []struct {
		lang Lang
		in   string
		code string // the charge code of the line, "" when it has none
		want string
	}{
		{LangEN, "Transfer from FOL000010", "", "Transfer from FOL000010"},
		{LangEN, "Room 209 - 12 Oct 2026", "", "Room 209 - 12 Oct 2026"},
		{LangID, "Transfer from FOL000010", "", "Transfer dari FOL000010"},
		{LangID, "Transfer to FOL000019", "", "Transfer ke FOL000019"},
		{LangID, "Room 209 - 12 Oct 2026", "", "Kamar 209 - 12 Okt 2026"},
		{LangID, "Room 5 - 3 May 2026", "", "Kamar 5 - 3 Mei 2026"},
		{LangID, "Room 5 - 3 Aug 2026", "", "Kamar 5 - 3 Agu 2026"},
		{LangID, "Payment PAY000001 (BANK_TRANSFER)", "", "Pembayaran PAY000001 (Transfer bank)"},
		{LangID, "Payment PAY000002 (CASH)", "", "Pembayaran PAY000002 (Tunai)"},
		{LangID, "Refund PAY000003 (CITY_LEDGER)", "", "Pengembalian PAY000003 (Piutang perusahaan)"},
		{LangID, "Reversal: Room 209 - 12 Oct 2026", "", "Pembalikan: Kamar 209 - 12 Okt 2026"},
		{LangID, "Adjustment: wrong rate", "", "Penyesuaian: wrong rate"},
		{LangID, "Minibar 1", "", "Minibar 1"},
		{LangID, "Bank transfer by the guest", "", "Bank transfer by the guest"},
		// D2b (_laporan 161): the fee and the forfeit of a banquet event (internal/banquet/cancel.go postClose), on their charge codes; the name of the event stays as it was typed
		{LangID, "Gala Dinner PT Maju · Cancellation fee", "CANCEL_FEE", "Gala Dinner PT Maju · Biaya pembatalan"},
		{LangID, "Gala Dinner PT Maju · Deposit forfeited", "BQT_FORFEIT", "Gala Dinner PT Maju · Deposit hangus"},
		{LangID, "Reversal: Gala Dinner PT Maju · Cancellation fee", "CANCEL_FEE", "Pembalikan: Gala Dinner PT Maju · Biaya pembatalan"},
		{LangEN, "Gala Dinner PT Maju · Cancellation fee", "CANCEL_FEE", "Gala Dinner PT Maju · Cancellation fee"},
		{LangID, "Gala Dinner PT Maju · Cancellation fee", "MISC", "Gala Dinner PT Maju · Cancellation fee"}, // typed on another charge code: printed as it was posted
		{LangID, "Gala Dinner PT Maju · Deposit forfeited", "CANCEL_FEE", "Gala Dinner PT Maju · Deposit forfeited"},
	}
	for _, c := range cases {
		if got := c.lang.FolioDescription(c.in, c.code); got != c.want {
			t.Errorf("%s %q (%s): %q, want %q", c.lang, c.in, c.code, got, c.want)
		}
	}
}
