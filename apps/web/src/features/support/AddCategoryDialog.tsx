import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { errorText } from '@/lib/errors';
import { useSaveCategory } from '../admin/api';

/** SUP-02: an administrator adds a category without leaving the case being written. */
export default function AddCategoryDialog({ onClose, onAdded }: { onClose: () => void; onAdded: (id: string) => void }) {
  const save = useSaveCategory();
  const [name, setName] = useState('');
  const [error, setError] = useState<string>();

  const submit = async () => {
    try {
      const c = await save.mutateAsync({ name: name.trim() }); // resolves once the list in the form has the new category
      toast.success(`Category ${c.name} added`);
      onAdded(c.id);
      onClose();
    } catch (e) {
      setError(errorText(e, 'Could not add the category.'));
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a support category</DialogTitle>
          <DialogDescription>Everyone can choose it at once. Rename it or switch it off in Settings.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation(); // must not submit the case form
            if (name.trim() && !save.isPending) void submit();
          }}
        >
          <div className="grid gap-1.5 text-sm">
            <label htmlFor="new-category">Category name</label>
            <Input
              id="new-category"
              autoFocus
              maxLength={100}
              placeholder="e.g. Visa assistance"
              value={name}
              aria-invalid={!!error}
              aria-describedby={error ? 'new-category-error' : undefined}
              onChange={(e) => {
                setName(e.target.value);
                setError(undefined);
              }}
            />
            {error && (
              <p id="new-category-error" role="alert" className="text-destructive">
                {error}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim() || save.isPending}>
              Add category
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
