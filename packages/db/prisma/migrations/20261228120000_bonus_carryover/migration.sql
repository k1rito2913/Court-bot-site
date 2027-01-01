-- Перенос нераспределённого остатка премиального фонда на следующую неделю.
ALTER TABLE "payments"."bonus_payouts"
  ADD COLUMN "carry_out_amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN "carry_in_amount" DECIMAL(14,2) NOT NULL DEFAULT 0;
