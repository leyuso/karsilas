-- ============================================================================
-- Karşılaş: Chat Photo Messaging + Web Push Notifications SQL Migration
-- Run in Supabase SQL Editor (safe to execute multiple times / idempotent)
-- ============================================================================

-- 1. Add image_url column to public.messages for chat photo messaging
ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS image_url TEXT;

-- Ensure empty-caption photo messages are allowed cleanly (body defaults to '')
ALTER TABLE public.messages
  ALTER COLUMN body SET DEFAULT '';

-- 2. Create public Storage bucket `chat-photos` for ephemeral chat photos
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'chat-photos',
  'chat-photos',
  true,
  15728640,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Storage RLS Policies for `chat-photos`
DROP POLICY IF EXISTS "chat_photos_public_read" ON storage.objects;
CREATE POLICY "chat_photos_public_read"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'chat-photos');

DROP POLICY IF EXISTS "chat_photos_authenticated_upload" ON storage.objects;
CREATE POLICY "chat_photos_authenticated_upload"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'chat-photos');

DROP POLICY IF EXISTS "chat_photos_owner_delete" ON storage.objects;
CREATE POLICY "chat_photos_owner_delete"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'chat-photos' AND owner = auth.uid());

-- 3. Web Push Subscriptions Table (`public.push_subscriptions`)
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT,
  auth TEXT,
  subscription JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_id
  ON public.push_subscriptions (user_id);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "push_subscriptions_select_own" ON public.push_subscriptions;
CREATE POLICY "push_subscriptions_select_own"
  ON public.push_subscriptions FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "push_subscriptions_insert_own" ON public.push_subscriptions;
CREATE POLICY "push_subscriptions_insert_own"
  ON public.push_subscriptions FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "push_subscriptions_update_own" ON public.push_subscriptions;
CREATE POLICY "push_subscriptions_update_own"
  ON public.push_subscriptions FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "push_subscriptions_delete_own" ON public.push_subscriptions;
CREATE POLICY "push_subscriptions_delete_own"
  ON public.push_subscriptions FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

-- 4. Scheduled Daily Notifications Pool (`public.daily_notifications`)
CREATE TABLE IF NOT EXISTS public.daily_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL DEFAULT 'Karşılaş',
  body TEXT NOT NULL,
  url TEXT NOT NULL DEFAULT '/',
  slot TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.daily_notifications ENABLE ROW LEVEL SECURITY;

-- Seed friendly Turkish messages if table is empty
INSERT INTO public.daily_notifications (title, body, url, slot, is_active)
SELECT v.title, v.body, v.url, v.slot, true
FROM (
  VALUES
    ('Karşılaş', 'Öğleden sonra kahve molası zamanı! Yakınında kimler aktif, hemen keşfet.', '/', 'afternoon'),
    ('Karşılaş', 'Aynı ortamda yeni biriyle tanışmaya ne dersin? Radarını aç ve etrafına göz at.', '/', 'afternoon'),
    ('Karşılaş', 'Akşam enerjisi başlıyor! Yakınındaki aktif kişilerle anlık karşılaş.', '/', 'evening'),
    ('Karşılaş', 'Günün yorgunluğunu kısa bir sohbetle at. Çevrende kimler var, şimdi bak!', '/', 'evening')
) AS v(title, body, url, slot)
WHERE NOT EXISTS (SELECT 1 FROM public.daily_notifications LIMIT 1);
