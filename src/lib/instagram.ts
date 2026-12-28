import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

/** Where every tile goes: the Instagram profile (the app opens it, on phones that have it). */
export const INSTAGRAM_URL = "https://www.instagram.com/knots.raw/";
export const INSTAGRAM_HANDLE = "knots.raw";

/** One post, as the instagram-feed function hands it over. */
export interface FeedPost {
  id: string;
  type: "image" | "video";
  src: string;
  poster: string | null;
  permalink?: string | null;
  timestamp?: string | null;
}

/** The latest posts from @knots.raw (cached server-side; new posts turn up by themselves). */
export function useInstagramPosts(): FeedPost[] | null {
  const [posts, setPosts] = useState<FeedPost[] | null>(null);
  useEffect(() => {
    let live = true;
    supabase.functions
      .invoke<{ posts?: FeedPost[] }>("instagram-feed", { body: { action: "feed" } })
      .then(({ data }) => live && setPosts(Array.isArray(data?.posts) ? data!.posts : []))
      .catch(() => live && setPosts([]));
    return () => {
      live = false;
    };
  }, []);
  return posts;
}

