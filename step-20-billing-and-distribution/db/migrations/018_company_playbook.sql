ALTER TABLE sales.company_settings
  ADD COLUMN IF NOT EXISTS product_terms text NOT NULL DEFAULT '' CHECK (char_length(product_terms) <= 2000),
  ADD COLUMN IF NOT EXISTS sign_off_steps jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(sign_off_steps) = 'array' AND jsonb_array_length(sign_off_steps) <= 10);
