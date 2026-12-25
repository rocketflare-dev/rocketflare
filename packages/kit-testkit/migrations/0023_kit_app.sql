CREATE TABLE "tenant_departure_keys" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"key_enc" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tenant_departure_keys" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "tenant_erased_departures" (
	"tenant_id" uuid NOT NULL,
	"address_hash" text NOT NULL,
	"departed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "tenant_erased_departures_tenant_id_address_hash_pk" PRIMARY KEY("tenant_id","address_hash")
);
--> statement-breakpoint
ALTER TABLE "tenant_erased_departures" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant_departure_keys" ADD CONSTRAINT "tenant_departure_keys_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_erased_departures" ADD CONSTRAINT "tenant_erased_departures_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "tenant_departure_keys_tenant_isolation" ON "tenant_departure_keys" AS PERMISSIVE FOR ALL TO "rocketflare_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_erased_departures_tenant_isolation" ON "tenant_erased_departures" AS PERMISSIVE FOR ALL TO "rocketflare_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);