-- Draft products: in the dashboard (signed-in admins) but not on the store until published.
-- Shoppers can't read a draft at all, not just not see it: the public read policy skips them.
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS draft boolean NOT NULL DEFAULT false;

DROP POLICY IF EXISTS "Products are publicly readable" ON public.products;
DROP POLICY IF EXISTS "Published products are publicly readable" ON public.products;
DROP POLICY IF EXISTS "Admins can read every product" ON public.products;

CREATE POLICY "Published products are publicly readable"
  ON public.products FOR SELECT
  TO anon
  USING (NOT draft);

CREATE POLICY "Admins can read every product"
  ON public.products FOR SELECT
  TO authenticated
  USING (true);
