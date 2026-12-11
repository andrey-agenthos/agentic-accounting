CREATE TABLE "location" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"parent_id" uuid,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"tax_account" text,
	"health_insurance_account" text,
	"public_revenue_accounts" jsonb,
	"is_default" boolean DEFAULT false NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "location_kind_chk" CHECK (kind IN ('ENTITY','CANTON')),
	CONSTRAINT "location_default_live_chk" CHECK (NOT is_default OR deleted_at IS NULL)
);
--> statement-breakpoint
CREATE TABLE "municipality" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"location_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "municipality_code_chk" CHECK (code ~ '^[0-9]{3}$')
);
--> statement-breakpoint
ALTER TABLE "sp" ADD COLUMN "municipality_id" uuid;--> statement-breakpoint
ALTER TABLE "location" ADD CONSTRAINT "location_parent_id_location_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."location"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "municipality" ADD CONSTRAINT "municipality_location_id_location_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "location_parent_idx" ON "location" USING btree ("parent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "location_default_uq" ON "location" USING btree ("is_default") WHERE is_default;--> statement-breakpoint
CREATE INDEX "municipality_location_idx" ON "municipality" USING btree ("location_id");--> statement-breakpoint
CREATE UNIQUE INDEX "municipality_location_code_uq" ON "municipality" USING btree ("location_id","code");--> statement-breakpoint
ALTER TABLE "sp" ADD CONSTRAINT "sp_municipality_id_municipality_id_fk" FOREIGN KEY ("municipality_id") REFERENCES "public"."municipality"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint

-- Reference data (spec/resources/locations.json, municipalities.json). Ids are the source ids.
-- Locations are a tree: an ENTITY is a root, a CANTON hangs under it. Only Republika Srpska is live and the default;
-- the rest is soft-deleted (deleted_at) so the API does not return it until it is switched on.
INSERT INTO "location" (id, parent_id, kind, name, is_default, deleted_at) VALUES ('b208ff93-50af-5ec1-8b79-971c0a6f4af0', NULL, 'ENTITY', 'Federacija Bosne i Hercegovine', false, now());
--> statement-breakpoint
INSERT INTO "location" (id, parent_id, kind, name, tax_account, health_insurance_account, deleted_at) VALUES ('01073149-ffae-4dfe-9c86-0d97d4758967', 'b208ff93-50af-5ec1-8b79-971c0a6f4af0', 'CANTON', 'Unsko-sanski kanton', '338-000-22100058-77', '338-500-22751661-53', now());
--> statement-breakpoint
INSERT INTO "location" (id, parent_id, kind, name, tax_account, health_insurance_account, deleted_at) VALUES ('108f0a84-2a3b-4f23-800b-d3ff9be5c1bd', 'b208ff93-50af-5ec1-8b79-971c0a6f4af0', 'CANTON', 'Srednjobosanski kanton', '134-113-0360000-194', '134-481-10082431-53', now());
--> statement-breakpoint
INSERT INTO "location" (id, parent_id, kind, name, tax_account, health_insurance_account, deleted_at) VALUES ('154f1841-36e7-4474-85bd-330eed495ad0', 'b208ff93-50af-5ec1-8b79-971c0a6f4af0', 'CANTON', 'Hercegovačko-neretvanski kanton', '134-209-0360000-146', '306-000-3214623-620', now());
--> statement-breakpoint
INSERT INTO "location" (id, parent_id, kind, name, tax_account, health_insurance_account, deleted_at) VALUES ('2bd07d20-865b-4b4c-8d1a-d0c2bd9a8f02', 'b208ff93-50af-5ec1-8b79-971c0a6f4af0', 'CANTON', 'Bosansko-podrinjski kanton', '101-140-0078226-394', '134-620-10082668-97', now());
--> statement-breakpoint
INSERT INTO "location" (id, parent_id, kind, name, tax_account, health_insurance_account, deleted_at) VALUES ('39ce77eb-132f-4801-bce2-485dc9fc7799', 'b208ff93-50af-5ec1-8b79-971c0a6f4af0', 'CANTON', 'Posavski kanton', '338-000-22104571-21', '161-080-00026400-20', now());
--> statement-breakpoint
INSERT INTO "location" (id, parent_id, kind, name, tax_account, health_insurance_account, deleted_at) VALUES ('5554f0c0-6feb-483c-b79c-b810dde24085', 'b208ff93-50af-5ec1-8b79-971c0a6f4af0', 'CANTON', 'Zapadno-hercegovački kanton', '338-000-22000040-13', '134-001-1110009-197', now());
--> statement-breakpoint
INSERT INTO "location" (id, parent_id, kind, name, tax_account, health_insurance_account, deleted_at) VALUES ('5bf482f2-3625-4d16-9d16-bea5796eb149', 'b208ff93-50af-5ec1-8b79-971c0a6f4af0', 'CANTON', 'Tuzlanski kanton', '132-100-02560000-80', '338-440-22124691-66', now());
--> statement-breakpoint
INSERT INTO "location" (id, parent_id, kind, name, tax_account, health_insurance_account, deleted_at) VALUES ('7c5975b7-8453-418d-8b94-16271655fae4', 'b208ff93-50af-5ec1-8b79-971c0a6f4af0', 'CANTON', 'Zeničko-dobojski kanton', '134-010-00000016-72', '134-010-00000021-57', now());
--> statement-breakpoint
INSERT INTO "location" (id, parent_id, kind, name, tax_account, health_insurance_account, deleted_at) VALUES ('bb443816-95c6-41e1-a521-8ad7a8706a60', 'b208ff93-50af-5ec1-8b79-971c0a6f4af0', 'CANTON', 'Kanton Sarajevo', '141-196-53200084-75', '154-921-20146172-45', now());
--> statement-breakpoint
INSERT INTO "location" (id, parent_id, kind, name, tax_account, health_insurance_account, deleted_at) VALUES ('d0699dea-b255-4893-8855-139c40276e49', 'b208ff93-50af-5ec1-8b79-971c0a6f4af0', 'CANTON', 'Kanton 10', '161-020-00335600-61', '154-921-20048246-10', now());
--> statement-breakpoint
INSERT INTO "location" (id, parent_id, kind, name, public_revenue_accounts, is_default, deleted_at) VALUES ('3e8e1411-9e58-4afa-add6-93b601eb13d1', NULL, 'ENTITY', 'Republika Srpska', '[{"order": 1, "bankName": "„ATOS BANK“ a.d. Banja Luka", "accountNumber": "567-241-82000004-96"}, {"order": 2, "bankName": "„NLB Banka“ a.d. Banja Luka", "accountNumber": "562-099-00000556-87"}, {"order": 3, "bankName": "Uni Credit Bank a.d. Banja Luka", "accountNumber": "551-001-00008915-56"}, {"order": 4, "bankName": "Banka Poštanska štedionica, a.d. Banja Luka", "accountNumber": "571-010-00002020-18"}, {"order": 5, "bankName": "Addiko Bank a.d. Banja Luka", "accountNumber": "552-000-00026269-20"}, {"order": 6, "bankName": "Naša banka a.d. Bijeljina, Filijala Banja Luka", "accountNumber": "554-004-00000192-37"}, {"order": 7, "bankName": "„NOVA BANKA“ a.d. Banja Luka", "accountNumber": "555-000-08053684-17"}, {"order": 8, "bankName": "MF banka a.d. Banjaluka", "accountNumber": "572-103-00000090-72"}]'::jsonb, true, NULL);
--> statement-breakpoint
INSERT INTO "municipality" (id, location_id, code, name, deleted_at) VALUES
  ('8c0d3138-14bf-4637-820e-376715ead449', '2bd07d20-865b-4b4c-8d1a-d0c2bd9a8f02', '033', 'Goražde', now()),
  ('3531c67e-c57e-4904-a8d9-0d5ca9d5cc09', '2bd07d20-865b-4b4c-8d1a-d0c2bd9a8f02', '134', 'Foča', now()),
  ('fb4acd8f-99c6-4e10-94c0-ced62f42d473', '2bd07d20-865b-4b4c-8d1a-d0c2bd9a8f02', '136', 'Pale', now()),
  ('6e6dc531-0871-400c-a3f8-48873f525d8b', '154f1841-36e7-4474-85bd-330eed495ad0', '021', 'Čapljina', now()),
  ('e923d46f-0d92-4790-88e0-0025f38367d6', '154f1841-36e7-4474-85bd-330eed495ad0', '023', 'Čitluk', now()),
  ('58c17e25-1e44-4e25-a391-9fcb9fed74a3', '154f1841-36e7-4474-85bd-330eed495ad0', '180', 'Grad Mostar', now()),
  ('a84ddfdc-5b9b-4182-877d-b40d5f367091', '154f1841-36e7-4474-85bd-330eed495ad0', '041', 'Jablanica', now()),
  ('46045ff5-9abd-4c22-ba85-2a4e438e699c', '154f1841-36e7-4474-85bd-330eed495ad0', '049', 'Konjic', now()),
  ('3ee74765-66f3-4658-9608-0b1990b5053f', '154f1841-36e7-4474-85bd-330eed495ad0', '107', 'Neum', now()),
  ('b396e651-5d91-4dd3-b569-b10ccef8f328', '154f1841-36e7-4474-85bd-330eed495ad0', '073', 'Prozor-Rama', now()),
  ('34c6df76-a349-40c4-8796-afebc7c6a666', '154f1841-36e7-4474-85bd-330eed495ad0', '207', 'Ravno', now()),
  ('7b17a19f-04be-4fc4-937d-d44062ee669f', '154f1841-36e7-4474-85bd-330eed495ad0', '086', 'Stolac', now()),
  ('cb725bbd-e9f4-4617-8bdd-e02b568fe935', 'd0699dea-b255-4893-8855-139c40276e49', '055', 'Livno', now()),
  ('45c7009c-2fc9-4f69-a068-7302ab14d2c7', 'd0699dea-b255-4893-8855-139c40276e49', '028', 'Tomislavgrad', now()),
  ('bcb71ad2-a4a6-4e0c-ac2e-6c75454b2ff5', 'd0699dea-b255-4893-8855-139c40276e49', '052', 'Kupres', now()),
  ('f9195fb8-fe42-44a1-979a-8687a7dff84f', 'd0699dea-b255-4893-8855-139c40276e49', '032', 'Glamoč', now()),
  ('5e225c53-a19a-4766-acae-e6bc4cc2ee46', 'd0699dea-b255-4893-8855-139c40276e49', '013', 'Bosansko Grahovo', now()),
  ('616b13f4-3050-4217-82ac-d13cf506f316', 'd0699dea-b255-4893-8855-139c40276e49', '027', 'Drvar', now()),
  ('6f04ba11-c09e-4a54-b1fd-178aa42ad668', 'bb443816-95c6-41e1-a521-8ad7a8706a60', '038', 'Hadžići', now()),
  ('3e1aff8d-e1c0-4b9d-a25b-4ccb3dcab49d', 'bb443816-95c6-41e1-a521-8ad7a8706a60', '040', 'Ilijaš', now()),
  ('d2ef25f0-3f65-47fb-bc88-54ff1d2ac703', 'bb443816-95c6-41e1-a521-8ad7a8706a60', '077', 'Centar', now()),
  ('1b94b23e-e75e-48ef-9240-0b50d825645d', 'bb443816-95c6-41e1-a521-8ad7a8706a60', '078', 'Ilidža', now()),
  ('4dea7782-6f8d-454a-96a7-f3bb6d18e1ec', 'bb443816-95c6-41e1-a521-8ad7a8706a60', '079', 'Novo Sarajevo', now()),
  ('2bf222c5-c061-4986-8e20-63253a44ca2d', 'bb443816-95c6-41e1-a521-8ad7a8706a60', '080', 'Vogošća', now()),
  ('e46181c5-e8e2-442e-a8e0-765ce4c70f05', 'bb443816-95c6-41e1-a521-8ad7a8706a60', '108', 'Novi Grad', now()),
  ('a32869c7-75ac-4fc1-9061-10ba5b7f0888', 'bb443816-95c6-41e1-a521-8ad7a8706a60', '109', 'Stari Grad', now()),
  ('2c8290e4-47fe-4537-84e8-35c520960a8c', 'bb443816-95c6-41e1-a521-8ad7a8706a60', '093', 'Trnovo', now()),
  ('51a2bcc7-c681-4e44-97ac-d244922c7890', '39ce77eb-132f-4801-bce2-485dc9fc7799', '068', 'Orašje', now()),
  ('9ec9d2d6-9d00-4c6a-a1ff-2e4e6ddca9a4', '39ce77eb-132f-4801-bce2-485dc9fc7799', '066', 'Odžak', now()),
  ('83ae2982-6120-4ee6-b995-824475bf7e7e', '39ce77eb-132f-4801-bce2-485dc9fc7799', '012', 'Domaljevac-Šamac', now()),
  ('663f5b5b-0d60-41bd-9ca1-ebe1deb23b5b', '108f0a84-2a3b-4f23-800b-d3ff9be5c1bd', '017', 'Bugojno', now()),
  ('7a359059-a21d-4289-82c9-f7b09a761a31', '108f0a84-2a3b-4f23-800b-d3ff9be5c1bd', '018', 'Busovača', now()),
  ('5466ba53-a47e-4780-ba84-2927ac634f4e', '108f0a84-2a3b-4f23-800b-d3ff9be5c1bd', '026', 'Donji Vakuf', now()),
  ('e98bb70f-24fd-46c2-8b92-fc3d6b692e31', '108f0a84-2a3b-4f23-800b-d3ff9be5c1bd', '050', 'Dobrezići', now()),
  ('fc232c46-6459-4de2-ad89-895839e0bbd7', '108f0a84-2a3b-4f23-800b-d3ff9be5c1bd', '030', 'Fojnica', now()),
  ('5310510e-ebaa-4947-a1d4-06ac220c314e', '108f0a84-2a3b-4f23-800b-d3ff9be5c1bd', '034', 'Gornji Vakuf', now()),
  ('ac478cb8-db7f-42ee-a655-33cf1672fcdb', '108f0a84-2a3b-4f23-800b-d3ff9be5c1bd', '042', 'Jajce', now()),
  ('62cd3d0b-493c-4561-bc03-459fb73c59d6', '108f0a84-2a3b-4f23-800b-d3ff9be5c1bd', '046', 'Kiseljak', now()),
  ('a17702d0-c521-42dd-a4bc-f2b5b0713269', '108f0a84-2a3b-4f23-800b-d3ff9be5c1bd', '051', 'Kreševo', now()),
  ('78439720-1690-45a7-9d3a-2f61de9cdb49', '108f0a84-2a3b-4f23-800b-d3ff9be5c1bd', '065', 'Novi Travnik', now()),
  ('32aaf15f-b2ce-461b-a906-96a22929293b', '108f0a84-2a3b-4f23-800b-d3ff9be5c1bd', '091', 'Travnik', now()),
  ('f4ac545d-b69a-49e7-9574-732616aff798', '108f0a84-2a3b-4f23-800b-d3ff9be5c1bd', '100', 'Vitez', now()),
  ('cdc72d6c-84c9-458a-98e9-10374cfa1650', '5bf482f2-3625-4d16-9d16-bea5796eb149', '001', 'Banovići', now()),
  ('21b76350-1852-44e1-96b3-a486ea1d8b1d', '5bf482f2-3625-4d16-9d16-bea5796eb149', '035', 'Gračanica', now()),
  ('9accab7c-8834-4394-8fb9-ef47fe7b606d', '5bf482f2-3625-4d16-9d16-bea5796eb149', '036', 'Gradačac', now()),
  ('fa8868a7-4242-44dc-a99b-de3ea8171599', '5bf482f2-3625-4d16-9d16-bea5796eb149', '044', 'Kalesija', now()),
  ('87dacd69-9a44-4ec8-b22c-beaede196c6a', '5bf482f2-3625-4d16-9d16-bea5796eb149', '047', 'Kladanj', now()),
  ('98167e0a-6b91-494c-9222-9543547257b4', '5bf482f2-3625-4d16-9d16-bea5796eb149', '056', 'Čelić', now()),
  ('03890990-82a3-4ca3-801c-97ec0c126baa', '5bf482f2-3625-4d16-9d16-bea5796eb149', '057', 'Lukavac', now()),
  ('a059dbfd-0d3e-4434-9739-b8f03497bc6c', '5bf482f2-3625-4d16-9d16-bea5796eb149', '085', 'Srebrenik', now()),
  ('bbf1ed7b-9a18-4b31-b992-bc74d1801b88', '5bf482f2-3625-4d16-9d16-bea5796eb149', '094', 'Tuzla', now()),
  ('54330560-8b55-4ee5-b5c4-f814ef1f7804', '5bf482f2-3625-4d16-9d16-bea5796eb149', '106', 'Živinice', now()),
  ('2f49043d-d5ff-477a-b28f-b2403fdfe95b', '5bf482f2-3625-4d16-9d16-bea5796eb149', '128', 'Doboj-Istok', now()),
  ('7513c183-709b-4725-87c3-778e166e777c', '5bf482f2-3625-4d16-9d16-bea5796eb149', '138', 'Sapna', now()),
  ('b84a6508-40da-4b58-9038-67b31400e9b1', '5bf482f2-3625-4d16-9d16-bea5796eb149', '142', 'Teočak', now()),
  ('b1104906-4144-4408-b56b-e583facf4777', '01073149-ffae-4dfe-9c86-0d97d4758967', '003', 'Bihać', now()),
  ('56cd64f1-9d22-4aa5-99b3-a76c60f064f4', '01073149-ffae-4dfe-9c86-0d97d4758967', '008', 'Bosanska Krupa', now()),
  ('0ffc3c3e-a51a-4733-8d18-6f92ea4cdfa5', '01073149-ffae-4dfe-9c86-0d97d4758967', '011', 'Bosanski Petrovac ', now()),
  ('9ec0f40c-5076-4f97-b8fc-dc0beb0dff52', '01073149-ffae-4dfe-9c86-0d97d4758967', '019', 'Cazin', now()),
  ('9ce24b03-9214-4952-94fa-97b5cd190c10', '01073149-ffae-4dfe-9c86-0d97d4758967', '048', 'Ključ ', now()),
  ('d1efd4f3-0977-4e09-b4a3-88dffc072b7e', '01073149-ffae-4dfe-9c86-0d97d4758967', '076', 'Sanski Most ', now()),
  ('fc518b26-71d2-4ee0-8abe-0a63c021e18c', '01073149-ffae-4dfe-9c86-0d97d4758967', '097', 'Velika Kladuša ', now()),
  ('d56b0e41-0979-4708-b12c-35e544280a0b', '01073149-ffae-4dfe-9c86-0d97d4758967', '124', 'Bužim ', now()),
  ('d67f4bbc-dcd3-4739-87b4-702942a63fe5', '5554f0c0-6feb-483c-b79c-b810dde24085', '054', 'Široki Brijeg', now()),
  ('39050ef1-031d-4445-8bdc-9f47bf87d2e3', '5554f0c0-6feb-483c-b79c-b810dde24085', '037', 'Grude', now()),
  ('e68fea95-a3ed-4d95-b13d-e21d9fb25e5e', '5554f0c0-6feb-483c-b79c-b810dde24085', '059', 'Ljubuški', now()),
  ('53077c4e-1d89-4a5b-bf06-bd97cd3bd3ca', '5554f0c0-6feb-483c-b79c-b810dde24085', '070', 'Posušje', now()),
  ('813d9fd4-8a28-4a13-b7a7-1b490ef305ad', '7c5975b7-8453-418d-8b94-16271655fae4', '016', 'Breza', now()),
  ('582c7b63-7430-4b0e-8dd2-adfb471a6e6c', '7c5975b7-8453-418d-8b94-16271655fae4', '043', 'Kakanj', now()),
  ('96b33224-48ba-49a6-b6a4-dc09ef72726f', '7c5975b7-8453-418d-8b94-16271655fae4', '060', 'Maglaj', now()),
  ('51225e41-355d-4ec6-8db7-836f9e8991a9', '7c5975b7-8453-418d-8b94-16271655fae4', '067', 'Olovo', now()),
  ('ab3f6dd1-f2b9-458e-a8c7-917a9cbe2c70', '7c5975b7-8453-418d-8b94-16271655fae4', '090', 'Tešanj', now()),
  ('96c7f061-564f-4629-a0ca-62c4b03b9606', '7c5975b7-8453-418d-8b94-16271655fae4', '096', 'Vareš', now()),
  ('731e3f00-f863-42f3-83dd-e7658d9dcbc8', '7c5975b7-8453-418d-8b94-16271655fae4', '098', 'Visoko', now()),
  ('e9e05500-ea76-4598-9fd6-637aef5da8db', '7c5975b7-8453-418d-8b94-16271655fae4', '102', 'Zavidovići', now()),
  ('2a816852-ce1b-48b5-a932-8e88db5152fa', '7c5975b7-8453-418d-8b94-16271655fae4', '103', 'Zenica', now()),
  ('8a3804b9-110c-4053-a10e-19b6d7fe7f45', '7c5975b7-8453-418d-8b94-16271655fae4', '105', 'Žepče', now()),
  ('8d51958b-c2cf-40ae-a057-52d209a2a350', '7c5975b7-8453-418d-8b94-16271655fae4', '132', 'Doboj-Jug', now()),
  ('ecb1488c-a818-4d13-bca0-6ed651cc19d1', '7c5975b7-8453-418d-8b94-16271655fae4', '025', 'Usora', now()),
  ('9c89e78f-8400-4ebf-88cd-035fdd873a41', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '001', 'Milići', NULL),
  ('dff81687-b916-4b0e-8732-edf9258ba2b6', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '002', 'Banja Luka', NULL),
  ('a68a9137-5d08-4d52-acd6-ebbdac664b8a', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '005', 'Bijeljina', NULL),
  ('19b41933-7319-4eac-bc3e-7c4b0aad7f22', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '006', 'Bileća', NULL),
  ('dac0c7f2-6e20-45d8-9101-33b5eb90f7a3', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '007', 'Kozarska Dubica', NULL),
  ('80cb6456-a5e9-4820-9146-e64d81cc8e3e', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '008', 'Gradiška', NULL),
  ('98f7aa98-f513-4e86-a2a3-dceecd464f2a', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '009', 'Krupa na Uni', NULL),
  ('8c479ddc-8eb5-47f1-9121-1cac0ddfa321', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '010', 'Brod', NULL),
  ('f3daa950-36ce-4989-a4ff-bb10752e59b4', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '011', 'Novi Grad', NULL),
  ('28144762-3d77-4ff6-b567-e67f784c9093', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '012', 'Petrovac', NULL),
  ('a81b9215-935c-4d67-9744-44e531fa9940', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '013', 'Šamac', NULL),
  ('53726f53-8a96-4bd3-9b54-254dc377b445', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '015', 'Bratunac', NULL),
  ('01e9f2af-94fc-44ab-9614-2821746e4eb3', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '023', 'Čajniče', NULL),
  ('6552606d-bf98-4961-a8de-1225dc8309ca', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '025', 'Čelinac', NULL),
  ('23ccbc20-3035-4e11-a84a-2cb4189e7183', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '027', 'Derventa', NULL),
  ('004ef270-a85b-4500-9a56-3367047633ef', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '028', 'Doboj', NULL),
  ('7bd779c5-5c67-475c-a58c-03cf80655b09', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '031', 'Foča', NULL),
  ('0a4c723c-544e-472f-843e-ae513aa192b4', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '033', 'Gacko', NULL),
  ('3e1d3757-bcd1-42b8-bb98-6297d49b42c3', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '034', 'Pelagićevo', NULL),
  ('ea98573c-ac38-48c8-9a74-1f66c4c5b724', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '036', 'Novo Goražde', NULL),
  ('90ba65e2-df39-4777-b559-5c83f7bd9fa9', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '038', 'Petrovo', NULL),
  ('8cf5c131-4a8c-47b1-a358-a3307843f5bb', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '041', 'Han Pijesak', NULL),
  ('8f566a6b-2dd0-4a6e-bcc2-dfc238beb34f', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '043', 'Jezero', NULL),
  ('2d47eb52-39ae-493c-be06-599ade516349', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '045', 'Osmaci', NULL),
  ('1bc7cb1f-109c-43a9-9bc2-707f9dd1b5a8', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '046', 'Kalinovik', NULL),
  ('2043b45f-5c7b-4306-8ad9-a6cd6afa1496', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '050', 'Ribnik', NULL),
  ('f973344e-6824-4ae8-8d19-02b2c7f7f8c7', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '053', 'Kotor Varoš', NULL),
  ('84cd97b2-edc8-4e4c-ab8b-a76813d13f54', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '055', 'Kupres', NULL),
  ('b601f874-4f61-4c9b-815c-5fd212ce176d', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '056', 'Laktaši', NULL),
  ('30be5633-f32e-4518-abf3-46d9f9c68ace', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '059', 'Lopare', NULL),
  ('f2121013-7233-4236-9537-7b7dacf835d7', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '061', 'Ljubinje', NULL),
  ('4407dfaf-a477-4987-8b47-4b2dd2c61440', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '064', 'Modriča', NULL),
  ('9586de46-db4c-4fc5-8a41-6e0b213b05af', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '066', 'Vukosavlje', NULL),
  ('6705fa93-8d8e-43fa-aa8e-45b27eed8652', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '067', 'Mrkonjić Grad', NULL),
  ('0930bed5-2f37-4a84-8510-c7413445a7c6', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '069', 'Nevesinje', NULL),
  ('98399ca9-6417-4ee9-9050-5ffe60538b0e', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '072', 'Donji Žabar', NULL),
  ('76b208b8-0717-4ce2-8283-7408deaf64b0', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '074', 'Prijedor', NULL),
  ('850f01f6-f16c-4150-be3a-c1867605db58', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '075', 'Prnjavor', NULL),
  ('248a73d3-b5ae-429a-b785-62cac2478c76', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '078', 'Rogatica', NULL),
  ('4d528966-dcfd-4852-9b5b-d79cf66945c6', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '080', 'Rudo', NULL),
  ('a9a13d96-3da0-4249-9287-4d1d5f96ce13', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '081', 'Oštra Luka', NULL),
  ('002d6cc5-a94e-48c6-940b-8eae94109b25', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '085', 'Istočna Ilidža', NULL),
  ('6bfbf8a3-88ad-476b-aa38-20421b366a7f', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '088', 'Istočno Novo Sarajevo', NULL),
  ('7bd13bb0-bb59-4cce-8a71-59f19539653c', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '089', 'Pale', NULL),
  ('a08e7b9f-1f45-459e-9e6e-f24f0bb7358d', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '090', 'Istočni Stari Grad', NULL),
  ('239bc1b6-d959-4d38-8053-9dc908736caa', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '091', 'Trnovo', NULL),
  ('2393fddf-aacd-4286-8569-3462c8fe477a', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '093', 'Kneževo', NULL),
  ('f02a70b7-0713-4e2d-81a3-af8a82841e56', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '094', 'Sokolac', NULL),
  ('d4a8b38f-0b50-478d-bad6-dc57484cdc6b', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '095', 'Srbac', NULL),
  ('89427bcd-1fdb-4537-ad7c-5dca2bb2a3c8', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '097', 'Srebrenica', NULL),
  ('89f3a1de-0611-4111-a1c5-18a28ff025e8', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '099', 'Berkovići', NULL),
  ('adfbd2ad-540d-4377-8729-b8b66318a784', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '100', 'Šekovići', NULL),
  ('8d652a6c-d2b2-4508-ab15-87f776e9ef79', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '102', 'Šipovo', NULL),
  ('b4bbd4ff-e1b1-43b0-8109-6059ea873391', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '103', 'Teslić', NULL),
  ('2a5ea4b0-435f-489c-9f76-1c3a6513d3da', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '105', 'Istočni Drvar', NULL),
  ('760dbf76-47ac-4920-9075-677cc224ece6', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '107', 'Trebinje', NULL),
  ('c47b4d44-c4d7-43eb-ad32-0b52c1cb1faf', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '109', 'Ugljevik', NULL),
  ('1ff0b1e0-b7a6-48d5-8b50-9d959b3a12c0', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '113', 'Višegrad', NULL),
  ('a774540f-7c79-49fd-a99d-64837d903505', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '116', 'Vlasenica', NULL),
  ('a71ac9ca-c4be-413f-8acf-4740142dc3ce', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '119', 'Zvornik', NULL),
  ('9df1dbe1-6617-4358-b9c5-37d27f84f4ac', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '135', 'Kostajnica', NULL),
  ('39461aa0-434a-45c8-ab67-e6fcc17fc612', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '136', 'Istočni Mostar', NULL),
  ('11d264b6-0ef2-45f4-9a62-305a895f760c', '3e8e1411-9e58-4afa-add6-93b601eb13d1', '138', 'Stanari', NULL);
--> statement-breakpoint
UPDATE "sp" SET municipality_id = m.id, municipality = m.code || ' ' || m.name
FROM "municipality" m
WHERE m.location_id = '3e8e1411-9e58-4afa-add6-93b601eb13d1' AND "sp".municipality_id IS NULL AND "sp".municipality IS NOT NULL
  AND (substring("sp".municipality from '^\d{3}') = m.code OR lower(trim("sp".municipality)) = lower(m.name) OR lower(regexp_replace("sp".municipality, '^\d{3}[\s,.-]*', '')) = lower(m.name));
--> statement-breakpoint
-- Platform reference data: the application reads it, only migrations change it.
REVOKE INSERT, UPDATE, DELETE ON "location", "municipality" FROM app_user;
