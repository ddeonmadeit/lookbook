import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";

interface FeedRow {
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
 * Settings → Instagram feed: the access token for the About page's strip of posts. Pasted once; the
 * instagram-feed function then keeps it alive and fetches new posts by itself.
 */
const InstagramFeedSettings = () => {
  const [row, setRow] = useState<FeedRow | null>(null);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState<"save" | "refresh" | null>(null);

  const load = useCallback(async () => {
    const { data } = await supabase
      .from("instagram_feed")
      .select("access_token,username,posts,posts_fetched_at,last_error")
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
      toast.error(after === "save" ? "Saved, but Instagram didn't accept it" : "Couldn't reach Instagram", { description: problem ?? undefined });
    } else {
      toast.success(`Connected as @${data.username ?? "?"}`, { description: `${data.posts ?? 0} posts on the About page.` });
    }
    await load();
  };

  const save = async () => {
    const value = token.trim();
    if (!value) return;
    if (/^EAA/.test(value)) {
      toast.error("That's a Facebook token", { description: "Generate one under Instagram → API setup with Instagram login (it starts with IG)." });
      return;
    }
    setBusy("save");
    try {
      // A brand-new token can't be refreshed for a day, so start its clock now; and fetch posts straight away.
      const { error } = await supabase
        .from("instagram_feed")
        .upsert({ id: 1, access_token: value, token_refreshed_at: new Date().toISOString(), posts_fetched_at: null, last_error: null });
      if (error) {
        toast.error("Couldn't save the token", { description: error.message });
        return;
      }
      setToken("");
      await refresh("save");
    } finally {
      setBusy(null);
    }
  };

  const connected = !!row?.access_token;
  const count = Array.isArray(row?.posts) ? (row!.posts as unknown[]).length : 0;

  return (
    <div className="space-y-2 border-t border-border pt-5">
      <Label className={label}>Instagram feed (About page)</Label>
      <p className="font-body text-[12px]">
        {connected
          ? `Connected${row?.username ? ` as @${row.username}` : ""} · ${count} posts · updated ${ago(row?.posts_fetched_at ?? null)}`
          : "Not connected yet: the About page shows no posts until it is."}
      </p>
      {row?.last_error && <p className="font-body text-[11px] text-destructive leading-relaxed">Last problem: {row.last_error}</p>}
      <div className="flex gap-2">
        <Input
          type="password"
          autoComplete="off"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder={connected ? "Paste a new access token to replace it" : "Paste the access token"}
          aria-label="Instagram access token"
        />
        <Button onClick={save} disabled={!token.trim() || busy !== null} className="flex-shrink-0">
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
        New posts appear by themselves (checked every 15 minutes) and the token is renewed automatically. To get a
        token: in your Meta app, open Instagram → API setup with Instagram login → Generate access tokens, add
        @knots.raw, and copy the token it shows (it starts with IG).
      </p>
    </div>
  );
};

export default InstagramFeedSettings;
