import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Loader2, Trash2, Plus, Upload } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import type { ManualImage, ManualOption, ManualVariant, ProductRow } from "@/lib/products";
import { optimizeImage } from "@/lib/optimizeImage";
import { storeOptimisedPhoto } from "@/lib/storeImage";

function slugify(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Cartesian product of the defined options → variant titles + selections. */
function buildCombos(options: ManualOption[]) {
  const real = options
    .map((o) => ({ name: o.name.trim(), values: o.values.filter((v) => v.trim()) }))
    .filter((o) => o.name && o.values.length);

  if (real.length === 0) return [];

  let combos: Array<Array<{ name: string; value: string }>> = [[]];
  for (const opt of real) {
    const next: Array<Array<{ name: string; value: string }>> = [];
    for (const combo of combos) {
      for (const value of opt.values) {
        next.push([...combo, { name: opt.name, value: value.trim() }]);
      }
    }
    combos = next;
  }

  return combos.map((selectedOptions) => ({
    title: selectedOptions.map((s) => s.value).join(" / "),
    selectedOptions,
  }));
}

/**
 * Concrete variants from options + per-variant stock. A blank stock value
 * means "not tracked": availability follows the product's In-stock switch.
 * A numeric stock drives availability automatically (0 = sold out).
 */
function buildVariants(
  options: ManualOption[],
  price: number,
  handle: string,
  available: boolean,
  stockByTitle: Record<string, string>,
): ManualVariant[] {
  return buildCombos(options).map(({ title, selectedOptions }) => {
    const raw = (stockByTitle[title] ?? "").trim();
    const stock = raw === "" ? null : Math.max(0, parseInt(raw, 10) || 0);
    return {
      id: `${handle}::${selectedOptions.map((s) => s.value).join("/")}`,
      title,
      price,
      available: stock !== null ? stock > 0 : available,
      stock,
      selectedOptions,
    };
  });
}

interface ProductFormProps {
  product: ProductRow | null;
  /** Position to give a brand-new product (appended to the end of the grid). */
  nextPosition: number;
  onSaved: () => void;
  onCancel: () => void;
  /** Offered when editing an existing product. */
  onDelete?: () => void;
}

const ProductForm = ({ product, nextPosition, onSaved, onCancel, onDelete }: ProductFormProps) => {
  const [title, setTitle] = useState(product?.title ?? "");
  const [handle, setHandle] = useState(product?.handle ?? "");
  const [handleEdited, setHandleEdited] = useState(!!product);
  const [description, setDescription] = useState(product?.description ?? "");
  const [price, setPrice] = useState(String(product?.price ?? ""));
  const [currency, setCurrency] = useState(product?.currency ?? "USD");
  const [available, setAvailable] = useState(product?.available ?? true);
  // A draft isn't on the store: only signed-in admins see it, here.
  const [draft, setDraft] = useState(product?.draft ?? false);
  const [sortOrder, setSortOrder] = useState(String(product?.sort_order ?? 0));
  const [weightGrams, setWeightGrams] = useState(String(product?.weight_grams ?? ""));
  const [images, setImages] = useState<ManualImage[]>(product?.images ?? []);
  const [imageUrl, setImageUrl] = useState("");
  const [options, setOptions] = useState<Array<{ name: string; valuesText: string }>>(
    (product?.options ?? []).map((o) => ({ name: o.name, valuesText: o.values.join(", ") })),
  );
  // Per-variant stock, keyed by variant title ("" key = single default variant).
  const [stockByTitle, setStockByTitle] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    (product?.variants ?? []).forEach((v) => {
      const key = v.title === "Default Title" ? "" : v.title;
      map[key] = v.stock === null || v.stock === undefined ? "" : String(v.stock);
    });
    return map;
  });
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const onTitleChange = (value: string) => {
    setTitle(value);
    if (!handleEdited) setHandle(slugify(value));
  };

  const addImageUrl = () => {
    const url = imageUrl.trim();
    if (!url) return;
    setImages((prev) => [...prev, { url, altText: title }]);
    setImageUrl("");
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    // Several at once, e.g. a whole shoot picked from the phone's photo library.
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    setUploading(true);
    try {
      for (const [i, file] of files.entries()) {
        // Store a fast-loading copy (≤1500px, WebP where the browser can make one)
        // and a small one for grid tiles, never the multi-megabyte original.
        const { full, thumb, fallbackType } = await optimizeImage(file);
        const folder = handle || slugify(title) || "product";
        const stored = await storeOptimisedPhoto(full, thumb, folder, images.length + i, fallbackType);
        setImages((prev) => [...prev, { url: stored.url, altText: title, thumb: stored.thumb }]);
      }
    } catch (err) {
      toast.error("Upload failed", { description: err instanceof Error ? err.message : String(err) });
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  const removeImage = (idx: number) => setImages((prev) => prev.filter((_, i) => i !== idx));

  const addOption = () => setOptions((prev) => [...prev, { name: "", valuesText: "" }]);
  const updateOption = (idx: number, field: "name" | "valuesText", value: string) =>
    setOptions((prev) => prev.map((o, i) => (i === idx ? { ...o, [field]: value } : o)));
  const removeOption = (idx: number) => setOptions((prev) => prev.filter((_, i) => i !== idx));

  /** Save; `publish` takes a draft live in the same step. */
  const handleSave = async (publish = false) => {
    const finalHandle = handle.trim() || slugify(title);
    if (!title.trim() || !finalHandle) {
      toast.error("Title is required");
      return;
    }
    const priceNum = parseFloat(price) || 0;
    const nextDraft = publish ? false : draft;
    // Going on the store needs what a shopper needs: a price and a photo.
    if (!nextDraft && priceNum <= 0) {
      toast.error("Add a price before it goes on the store", { description: "Or keep it as a draft for now." });
      return;
    }
    if (!nextDraft && images.length === 0) {
      toast.error("Add a photo before it goes on the store", { description: "Or keep it as a draft for now." });
      return;
    }
    const parsedOptions: ManualOption[] = options
      .map((o) => ({
        name: o.name.trim(),
        values: o.valuesText.split(",").map((v) => v.trim()).filter(Boolean),
      }))
      .filter((o) => o.name && o.values.length);

    let variants = buildVariants(parsedOptions, priceNum, finalHandle, available, stockByTitle);
    // No options but a stock number set: create the single default variant so
    // stock can still be tracked.
    if (variants.length === 0 && (stockByTitle[""] ?? "").trim() !== "") {
      const stock = Math.max(0, parseInt(stockByTitle[""], 10) || 0);
      variants = [
        {
          id: `${finalHandle}::default`,
          title: "Default Title",
          price: priceNum,
          available: stock > 0,
          stock,
          selectedOptions: [],
        },
      ];
    }

    const payload = {
      handle: finalHandle,
      title: title.trim(),
      description: description.trim() || null,
      description_html: null,
      price: priceNum,
      currency: currency.trim() || "USD",
      images: images as unknown as Json,
      options: parsedOptions as unknown as Json,
      variants: variants as unknown as Json,
      available,
      draft: nextDraft,
      sort_order: parseInt(sortOrder, 10) || 0,
      weight_grams: Math.max(0, parseInt(weightGrams, 10) || 0),
      ...(product ? {} : { position: nextPosition }),
    };

    setSaving(true);
    try {
      const query = product
        ? supabase.from("products").update(payload).eq("id", product.id)
        : supabase.from("products").insert(payload);
      let { error } = await query;
      // The "position" column only exists once its migration has been run;
      // retry without it rather than blocking product creation entirely.
      if (error && "position" in payload) {
        const { position: _position, ...withoutPosition } = payload;
        const retryQuery = product
          ? supabase.from("products").update(withoutPosition).eq("id", product.id)
          : supabase.from("products").insert(withoutPosition);
        ({ error } = await retryQuery);
      }
      if (error) {
        toast.error("Could not save product", { description: error.message });
        return;
      }
      if (publish) setDraft(false);
      toast.success(
        nextDraft ? "Draft saved" : publish || (product?.draft && !nextDraft) ? "Published: it's on the store" : product ? "Product updated" : "Product added",
        nextDraft ? { description: "Not on the store until you publish it." } : undefined,
      );
      onSaved();
    } finally {
      setSaving(false);
    }
  };

  const inputLabel = "text-[10px] uppercase tracking-[0.15em] font-body text-muted-foreground";

  return (
    <div className="space-y-5">
      <div className={`flex items-start gap-3 rounded-md border p-3 ${draft ? "border-dashed border-border bg-muted/40" : "border-border"}`}>
        <Switch checked={draft} onCheckedChange={setDraft} id="draft" className="mt-0.5" />
        <div className="min-w-0">
          <Label htmlFor="draft" className={inputLabel}>Draft</Label>
          <p className="font-body text-[11px] text-muted-foreground mt-0.5">
            {draft
              ? "Hidden from the store. Only you can see it, here, until you publish it."
              : "On the store. Turn this on to hide it while you work on it."}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-1.5 sm:col-span-2">
          <Label className={inputLabel}>Title *</Label>
          <Input value={title} onChange={(e) => onTitleChange(e.target.value)} />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label className={inputLabel}>Handle (URL slug)</Label>
          <Input
            value={handle}
            onChange={(e) => {
              setHandle(e.target.value);
              setHandleEdited(true);
            }}
            placeholder="auto-generated from title"
          />
        </div>
        <div className="space-y-1.5">
          <Label className={inputLabel}>Price</Label>
          <Input type="number" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label className={inputLabel}>Currency</Label>
          <Input value={currency} onChange={(e) => setCurrency(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label className={inputLabel}>Display number</Label>
          <Input type="number" value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} />
          <p className="font-body text-[10px] text-muted-foreground">
            Shown on the storefront as the zero-padded product number (e.g. 25 →
            "025"). Grid position is set separately from the products list.
          </p>
        </div>
        <div className="space-y-1.5">
          <Label className={inputLabel}>Shipping weight (g)</Label>
          <Input
            type="number"
            inputMode="numeric"
            min={0}
            placeholder="store default"
            value={weightGrams}
            onChange={(e) => setWeightGrams(e.target.value)}
          />
          <p className="font-body text-[10px] text-muted-foreground">
            Used to price shipping. Include packaging. Blank uses the default
            set in Settings.
          </p>
        </div>
        <div className="flex items-center gap-3 pt-6">
          <Switch checked={available} onCheckedChange={setAvailable} id="available" />
          <Label htmlFor="available" className={inputLabel}>In stock</Label>
        </div>
      </div>

      <div className="space-y-1.5">
        <Label className={inputLabel}>Description</Label>
        <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={4} />
      </div>

      {/* Images */}
      <div className="space-y-2">
        <Label className={inputLabel}>Images</Label>
        {images.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {images.map((img, idx) => (
              <div key={idx} className="relative w-16 h-16 max-sm:w-[76px] max-sm:h-[76px] border border-border flex items-center justify-center">
                <img src={img.thumb || img.url} alt={img.altText ?? ""} className="max-w-full max-h-full object-contain" />
                <button
                  type="button"
                  onClick={() => removeImage(idx)}
                  aria-label="Remove photo"
                  className="absolute -top-2 -right-2 bg-background border border-border rounded-full p-0.5 max-sm:p-1.5 text-muted-foreground hover:text-foreground"
                >
                  <Trash2 className="w-3 h-3 max-sm:w-3.5 max-sm:h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="flex gap-2">
          <Input
            value={imageUrl}
            onChange={(e) => setImageUrl(e.target.value)}
            placeholder="Paste image URL"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addImageUrl();
              }
            }}
          />
          <Button type="button" variant="outline" onClick={addImageUrl} className="flex-shrink-0">
            Add
          </Button>
        </div>
        <div>
          <input
            type="file"
            accept="image/*"
            multiple
            id="image-upload"
            className="hidden"
            onChange={handleFileUpload}
          />
          <Button
            type="button"
            variant="outline"
            disabled={uploading}
            onClick={() => document.getElementById("image-upload")?.click()}
            className="text-[11px]"
          >
            {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4 mr-2" />}
            Upload photos
          </Button>
        </div>
      </div>

      {/* Options */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label className={inputLabel}>Options (e.g. Size, Color)</Label>
          <Button type="button" variant="ghost" size="sm" onClick={addOption} className="text-[11px]">
            <Plus className="w-3 h-3 mr-1" /> Add option
          </Button>
        </div>
        {options.map((opt, idx) => (
          <div key={idx} className="flex gap-2 items-start">
            <Input
              value={opt.name}
              onChange={(e) => updateOption(idx, "name", e.target.value)}
              placeholder="Name (Size)"
              className="w-1/3"
            />
            <Input
              value={opt.valuesText}
              onChange={(e) => updateOption(idx, "valuesText", e.target.value)}
              placeholder="Values, comma separated (S, M, L)"
              className="flex-1"
            />
            <Button type="button" variant="ghost" size="icon" onClick={() => removeOption(idx)} className="flex-shrink-0">
              <Trash2 className="w-4 h-4" />
            </Button>
          </div>
        ))}
        {options.length === 0 && (
          <p className="font-body text-[10px] text-muted-foreground">
            No options — the product is sold as a single variant.
          </p>
        )}
      </div>

      {/* Inventory */}
      <div className="space-y-2">
        <Label className={inputLabel}>Inventory</Label>
        {(() => {
          const combos = buildCombos(
            options.map((o) => ({
              name: o.name,
              values: o.valuesText.split(",").map((v) => v.trim()).filter(Boolean),
            })),
          );
          const rows = combos.length > 0 ? combos.map((c) => c.title) : [""];
          return (
            <div className="space-y-1.5">
              {rows.map((title) => (
                <div key={title || "__default"} className="flex items-center gap-2">
                  <span className="font-body text-[11px] flex-1 truncate">
                    {title || "Stock on hand"}
                  </span>
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    placeholder="—"
                    className="w-24 text-right"
                    value={stockByTitle[title] ?? ""}
                    onChange={(e) =>
                      setStockByTitle((prev) => ({ ...prev, [title]: e.target.value }))
                    }
                  />
                </div>
              ))}
              <p className="font-body text-[10px] text-muted-foreground leading-relaxed">
                Leave blank to not track stock (availability follows the In-stock switch).
                With a number set, items sell out automatically at 0.
              </p>
            </div>
          );
        })()}
      </div>

      {/* Stays in reach at the bottom while scrolling a long form. */}
      <div className="sticky bottom-0 -mx-6 -mb-6 max-sm:-mx-4 max-sm:-mb-[calc(env(safe-area-inset-bottom)+16px)] px-6 max-sm:px-4 py-3 max-sm:pb-[calc(env(safe-area-inset-bottom)+12px)] bg-background border-t border-border flex items-center gap-2">
        {onDelete && (
          <Button
            type="button"
            variant="ghost"
            onClick={onDelete}
            aria-label="Delete product"
            className="text-destructive hover:text-destructive px-2 max-sm:h-11"
          >
            <Trash2 className="w-4 h-4 sm:mr-1.5" />
            <span className="hidden sm:inline">Delete</span>
          </Button>
        )}
        <div className="flex-1" />
        <Button type="button" variant="outline" onClick={onCancel} className="max-sm:h-11">
          Cancel
        </Button>
        {draft ? (
          <>
            <Button type="button" variant="outline" onClick={() => handleSave()} disabled={saving} className="max-sm:h-11">
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save draft"}
            </Button>
            <Button type="button" onClick={() => handleSave(true)} disabled={saving} className="max-sm:h-11 max-sm:flex-1 max-sm:max-w-[160px]">
              Publish
            </Button>
          </>
        ) : (
          <Button type="button" onClick={() => handleSave()} disabled={saving} className="max-sm:h-11 max-sm:flex-1 max-sm:max-w-[200px]">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : product ? "Save changes" : "Add product"}
          </Button>
        )}
      </div>
    </div>
  );
};

export default ProductForm;
