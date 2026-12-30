ALTER TABLE site_settings ADD COLUMN monthly_special_title TEXT NOT NULL DEFAULT '';
ALTER TABLE site_settings ADD COLUMN monthly_special_description TEXT NOT NULL DEFAULT '';
ALTER TABLE site_settings ADD COLUMN monthly_special_listed_price_cents INTEGER NOT NULL DEFAULT 0 CHECK (monthly_special_listed_price_cents >= 0);
ALTER TABLE site_settings ADD COLUMN monthly_special_price_cents INTEGER NOT NULL DEFAULT 0 CHECK (monthly_special_price_cents >= 0);
ALTER TABLE site_settings ADD COLUMN show_monthly_special INTEGER NOT NULL DEFAULT 0 CHECK (show_monthly_special IN (0, 1));
