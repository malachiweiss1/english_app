"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { queryKeys, type BookWithProgress } from "@/lib/data/hooks";
import { useT } from "@/lib/i18n/context";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, Label, Textarea } from "@/components/ui/input";

export function BookEditDialog({ book, open, onOpenChange }: { book: BookWithProgress; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(book.title);
  const [author, setAuthor] = useState(book.author ?? "");
  const [description, setDescription] = useState(book.description ?? "");

  const save = useMutation({
    mutationFn: async () => {
      const { error } = await getSupabaseBrowserClient()
        .from("books")
        .update({ title: title.trim() || book.title, author: author.trim() || null, description: description.trim() || null })
        .eq("id", book.id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.books });
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
      toast.success(t("common.saved"));
      onOpenChange(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={t("common.close")}>
        <DialogHeader>
          <DialogTitle>{t("library.editTitle")}</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="book-title">{t("library.titleLabel")}</Label>
            <Input id="book-title" dir="auto" value={title} maxLength={500} required onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="book-author">{t("library.authorLabel")}</Label>
            <Input id="book-author" dir="auto" value={author} maxLength={300} onChange={(e) => setAuthor(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="book-description">{t("library.descriptionLabel")}</Label>
            <Textarea id="book-description" dir="auto" value={description} maxLength={5000} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t("common.cancel")}</Button>
            <Button type="submit" disabled={save.isPending || !title.trim()}>{save.isPending ? t("common.saving") : t("common.save")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
