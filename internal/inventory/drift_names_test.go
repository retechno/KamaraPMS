package inventory_test

import (
	"context"
	"strings"
	"testing"

	"kamarapms/internal/inventory"
)

// A balance that disagrees with its ledger holds the night audit (35-inventory.md 5.7). The blocker names the item and the warehouse by code and name, not by
// their ids, so the night auditor knows what to look at; the ids stay in the ref and in item_id / warehouse_id.
func TestTheDriftBlockerNamesTheItemAndTheWarehouse(t *testing.T) {
	f := newFx(t, "FIFO", 0)
	p := f.pair("BAR", "SIRUP")
	f.in(t, inventory.KindReceipt, p, "10", "50000")
	// a balance that someone changed behind the writer, and its layers with it
	if _, err := f.Pool.Exec(context.Background(), `UPDATE inv_balances SET qty = qty + 1, value = value + 100 WHERE warehouse_id = $1 AND item_id = $2`, p.WarehouseID, p.ItemID); err != nil {
		t.Fatal(err)
	}
	day, err := f.Tenancy.CurrentBusinessDay(f.admin, f.propID)
	must(t, err)
	blockers, _, err := f.svc.NightAuditStock(f.admin, f.tenantID, f.propID, day.BusinessDate)
	must(t, err)
	var parts []string
	for _, b := range blockers {
		if b.Code != inventory.FindBalanceDrift {
			continue
		}
		parts = append(parts, b.Params["part"])
		if b.Params["item"] != "SIRUP · Sirup" || b.Params["warehouse"] != "BAR · BAR store" {
			t.Fatalf("names of a %s drift: %v", b.Params["part"], b.Params)
		}
		if b.Params["item_id"] != itoa64(p.ItemID) || b.Params["warehouse_id"] != itoa64(p.WarehouseID) {
			t.Fatalf("ids of a %s drift: %v", b.Params["part"], b.Params)
		}
		if !strings.Contains(b.Message, "SIRUP · Sirup") || !strings.Contains(b.Message, "BAR · BAR store") {
			t.Fatalf("message of a %s drift: %s", b.Params["part"], b.Message)
		}
	}
	if strings.Join(parts, ",") != "balance,layers" {
		t.Fatalf("drift parts: %v (blockers %+v)", parts, blockers)
	}
}
