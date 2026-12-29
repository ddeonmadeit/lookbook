-- NYE's free guest list takes 30 people instead of 20 (the owner's call, 29 Dec).
UPDATE public.guest_list_links SET max_guests = 30 WHERE event = 'nye-2026-guests';
