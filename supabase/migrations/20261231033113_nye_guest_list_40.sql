-- NYE's free guest list takes 40 people instead of 30 (the owner's call, 31 Dec).
UPDATE public.guest_list_links SET max_guests = 40 WHERE event = 'nye-2026-guests';
