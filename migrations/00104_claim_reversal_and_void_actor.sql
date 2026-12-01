-- +goose Up
-- Two notes of the review of 00101 (docs/architecture/40-card-settlement-void.md):
--
--   tax_return_input_claims_reversal_check   bill_id and line_no are compared with IS DISTINCT FROM, as settlement_id already is, so that a
--                                            NULL never decides the check. What it accepts and refuses does not change (db/tests/schema_test.sql,
--                                            "The reversal of an input VAT claim"): a claim names exactly one source (tax_return_input_claims_source_ck),
--                                            so where one side is NULL and the other not, the settlement or the sign of the amount already differ.
--                                            The one case they would not cover, a reversal of a claim this property does not have, is kept as
--                                            it was: the foreign key refuses a bill line or a credit note line, the check refuses a settlement.
--   card_settlements_voided_ck               a voided settlement also names who voided it (voided_by).

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM card_settlements WHERE status = 'VOIDED' AND voided_by IS NULL) THEN
        RAISE EXCEPTION 'migration 00104 stopped: % voided card settlement(s) do not say who voided them (card_settlements.voided_by is empty). The author of each void is in the audit log (action bank.settlement_voided); a voided settlement cannot be changed (trigger card_settlements_void_only), so a database administrator fills voided_by with that trigger disabled, then runs the migration again',
            (SELECT count(*) FROM card_settlements WHERE status = 'VOIDED' AND voided_by IS NULL);
    END IF;
END
$$;
-- +goose StatementEnd

ALTER TABLE card_settlements DROP CONSTRAINT card_settlements_voided_ck;
ALTER TABLE card_settlements ADD CONSTRAINT card_settlements_voided_ck CHECK (
    (status = 'VOIDED') = (voided_at IS NOT NULL) AND (status = 'VOIDED') = (void_journal_id IS NOT NULL) AND (status = 'VOIDED') = (void_reason IS NOT NULL)
    AND (status <> 'VOIDED' OR voided_by IS NOT NULL));

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION tax_return_input_claims_reversal_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    o record;
BEGIN
    IF NEW.reverses_claim_id IS NULL THEN
        RETURN NEW;
    END IF;
    SELECT bill_id, line_no, settlement_id, amount, reverses_claim_id INTO o FROM tax_return_input_claims WHERE property_id = NEW.property_id AND id = NEW.reverses_claim_id;
    IF NOT FOUND THEN
        -- No such claim in this property: the foreign key tax_return_input_claims_reverses_fk refuses it, after this trigger. A settlement
        -- reversal was refused here already (no claim has its settlement), and still is.
        IF NEW.settlement_id IS NOT NULL THEN
            RAISE EXCEPTION 'a reversal reverses a claim of the same bill line for the same amount'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'tax_return_input_claims_reversal';
        END IF;
        RETURN NEW;
    END IF;
    IF o.reverses_claim_id IS NOT NULL OR o.bill_id IS DISTINCT FROM NEW.bill_id OR o.line_no IS DISTINCT FROM NEW.line_no OR o.amount <> -NEW.amount
       OR o.settlement_id IS DISTINCT FROM NEW.settlement_id THEN
        RAISE EXCEPTION 'a reversal reverses a claim of the same bill line for the same amount'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'tax_return_input_claims_reversal';
    END IF;
    RETURN NEW;
END
$$;
-- +goose StatementEnd

-- +goose Down
-- The function and the check of 00101.
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION tax_return_input_claims_reversal_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    o record;
BEGIN
    IF NEW.reverses_claim_id IS NULL THEN
        RETURN NEW;
    END IF;
    SELECT bill_id, line_no, settlement_id, amount, reverses_claim_id INTO o FROM tax_return_input_claims WHERE property_id = NEW.property_id AND id = NEW.reverses_claim_id;
    IF o.reverses_claim_id IS NOT NULL OR o.bill_id <> NEW.bill_id OR o.line_no <> NEW.line_no OR o.amount <> -NEW.amount
       OR o.settlement_id IS DISTINCT FROM NEW.settlement_id THEN
        RAISE EXCEPTION 'a reversal reverses a claim of the same bill line for the same amount'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'tax_return_input_claims_reversal';
    END IF;
    RETURN NEW;
END
$$;
-- +goose StatementEnd
ALTER TABLE card_settlements DROP CONSTRAINT card_settlements_voided_ck;
ALTER TABLE card_settlements ADD CONSTRAINT card_settlements_voided_ck CHECK (
    (status = 'VOIDED') = (voided_at IS NOT NULL) AND (status = 'VOIDED') = (void_journal_id IS NOT NULL) AND (status = 'VOIDED') = (void_reason IS NOT NULL));
