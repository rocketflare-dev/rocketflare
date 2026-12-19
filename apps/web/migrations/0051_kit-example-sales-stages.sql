-- example-sales: the pipeline stages replace new | qualified | disqualified. A lead the qualify
-- agent turned away was `disqualified`; it is `lost` now. The column keeps its name (`status`);
-- the code reads it as `stage`.
UPDATE "example_leads" SET "status" = 'lost' WHERE "status" = 'disqualified';--> statement-breakpoint
CREATE INDEX "example_leads_tenant_stage_idx" ON "example_leads" USING btree ("tenant_id","status");
