import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { beholdFeedUrl, isFacebookToken, isInstagramToken } from "../../../supabase/functions/instagram-feed/posts";

interface FeedRow {
  feed_url: string | null;
  access_token: string | null;
  username: string | null;
  posts: unknown;
  posts_fetched_at: string | null;
  last_error: string | null;
}

const label = "text-[10px] uppercase tracking-[0.15em] font-body text-muted-foreground";

function ago(iso: string | null): string {
  if (!iso) return "never";
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
}

/**
 * Settings → Instagram feed: where the About page's strip of posts comes from. Normally a Behold feed link
 * (behold.so connects with an Instagram login, no Facebook needed); an Instagram API token also works.
 * Pasted once; the instagram-feed function then fetches new posts by itself.
 */
const InstagramFeedSettings = () => {
  const [row, setRow] = useState<FeedRow | null>(null);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState<"save" | "refresh" | null>(null);

  const load = useCallback(async () => {
    const { data } = await supabase
      .from("instagram_feed")
      .select("feed_url,access_token,username,posts,posts_fetched_at,last_error")
      .eq("id", 1)
      .maybeSingle();
    setRow((data as FeedRow | null) ?? null);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const refresh = async (after: "save" | "refresh") => {
    const { data, error } = await supabase.functions.invoke<{ ok?: boolean; posts?: number; username?: string; error?: string }>(
      "instagram-feed",
      { body: { action: "refresh" } },
    );
    let problem: string | null = data?.error ?? null;
    if (error) {
      // The function's own message is in the response body.
      const body = await (error as { context?: Response }).context?.json?.().catch(() => null);
      problem = body?.error ?? error.message;
    }
    if (problem || !data?.ok) {
      toast.error(after === "save" ? "Saved, but the posts didn't load" : "Couldn't load the posts", { description: problem ?? undefined });
    } else {
      toast.success(`Connected${data.username ? ` as @${data.username}` : ""}`, { description: `${data.posts ?? 0} posts on the About page.` });
    }
    await load();
  };

  const save = async () => {
    const input = value.trim();
    if (!input) return;
    let source: { feed_url: string | null; access_token: string | null; token_refreshed_at: string | null };
    if (/^https?:\/\//i.test(input)) {
      const url = beholdFeedUrl(input);
      if (!url) {
        toast.error("That isn't a Behold feed link", { description: "Copy your feed's link in Behold: it starts with https://feeds.behold.so/" });
        return;
      }
      source = { feed_url: url, access_token: null, token_refreshed_at: null };
    } else if (isFacebookToken(input)) {
      toast.error("That's a Facebook token", { description: "Paste the feed link from Behold instead (https://feeds.behold.so/…)." });
      return;
    } else if (isInstagramToken(input)) {
      // A brand-new token can't be refreshed for a day, so start its clock now.
      source = { feed_url: null, access_token: input, token_refreshed_at: new Date().toISOString() };
    } else {
      toast.error("Paste the feed link from Behold", { description: "It starts with https://feeds.behold.so/" });
      return;
    }
    setBusy("save");
    try {
      // Fetch posts straight away (posts_fetched_at cleared).
      const { error } = await supabase
        .from("instagram_feed")
        .upsert({ id: 1, ...source, posts_fetched_at: null, last_error: null });
      if (error) {
        toast.error("Couldn't save it", { description: error.message });
        return;
      }
      setValue("");
      await refresh("save");
    } finally {
      setBusy(null);
    }
  };

  const connected = !!(row?.feed_url || row?.access_token);
  const count = Array.isArray(row?.posts) ? (row!.posts as unknown[]).length : 0;
  const via = row?.feed_url ? " via Behold" : row?.access_token ? " with an Instagram token" : "";

  return (
    <div className="space-y-2 border-t border-border pt-5">
      <Label className={label}>Instagram feed (About page)</Label>
      <p className="font-body text-[12px]">
        {connected
          ? `Connected${row?.username ? ` as @${row.username}` : ""}${via} · ${count} posts · updated ${ago(row?.posts_fetched_at ?? null)}`
          : "Not connected yet: the About page shows no posts until it is."}
      </p>
      {row?.last_error && <p className="font-body text-[11px] text-destructive leading-relaxed">Last problem: {row.last_error}</p>}
      <div className="flex gap-2">
        <Input
          type="text"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={connected ? "Paste a new feed link to replace it" : "https://feeds.behold.so/…"}
          aria-label="Behold feed link"
        />
        <Button onClick={save} disabled={!value.trim() || busy !== null} className="flex-shrink-0">
          {busy === "save" ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save"}
        </Button>
      </div>
      {connected && (
        <Button
          variant="outline"
          size="sm"
          disabled={busy !== null}
          onClick={async () => {
            setBusy("refresh");
            try {
              await refresh("refresh");
            } finally {
              setBusy(null);
            }
          }}
        >
          {busy === "refresh" ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5 mr-1.5" />}
          Check for new posts now
        </Button>
      )}
      <p className="font-body text-[10px] text-muted-foreground leading-relaxed">
        To connect (no Facebook needed): sign up free at behold.so, tap Connect and log in with Instagram as
        @knots.raw (it must be a Business or Creator account), create a JSON feed, and paste its link here. New
        posts then appear by themselves: Behold's free plan shows your latest 6 and checks for new ones daily;
        its $10 plan shows up to 50, hourly.
      </p>
    </div>
  );
};

export default InstagramFeedSettings;
