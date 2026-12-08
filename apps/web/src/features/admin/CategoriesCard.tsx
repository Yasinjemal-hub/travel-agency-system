import { useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { ErrorState } from '@/components/app/States';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { errorText } from '@/lib/errors';
import { useAllCategories, useSaveCategory } from './api';

/** SUP-02: the administrator adds, renames and switches support categories. Saved at once, not with the settings form. */
export default function CategoriesCard() {
  const list = useAllCategories();
  const save = useSaveCategory();
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const run = async (body: { id?: string; name?: string; isActive?: boolean }, done?: () => void) => {
    try {
      await save.mutateAsync(body);
      done?.();
    } catch (e) {
      toast.error(errorText(e, 'Could not save the category.'));
    }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Support categories</CardTitle>
        <CardDescription>Changes are saved at once. A switched-off category stays on old cases.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {list.isPending && <p className="text-sm text-muted-foreground">Loading…</p>}
        {list.isError && <ErrorState error={list.error} onRetry={() => list.refetch()} />}
        <ul className="divide-y">
          {(list.data?.data ?? []).map((c) => (
            <li key={c.id} className="flex min-h-12 items-center gap-3 text-sm">
              {renaming?.id === c.id ? (
                <form
                  className="flex flex-1 gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (renaming.name.trim()) void run({ id: c.id, name: renaming.name.trim() }, () => setRenaming(null));
                  }}
                >
                  <Input aria-label="Category name" autoFocus maxLength={100} value={renaming.name} onChange={(e) => setRenaming({ id: c.id, name: e.target.value })} />
                  <Button type="submit" disabled={save.isPending}>
                    Save
                  </Button>
                  <Button type="button" variant="outline" onClick={() => setRenaming(null)}>
                    Cancel
                  </Button>
                </form>
              ) : (
                <>
                  <span className="flex-1">
                    {c.name} <span className="text-muted-foreground">· {c.cases} cases</span>
                  </span>
                  {!c.isDefault && (
                    <>
                      <Button type="button" size="icon" variant="ghost" aria-label={`Rename ${c.name}`} onClick={() => setRenaming({ id: c.id, name: c.name })}>
                        <Pencil className="size-4" />
                      </Button>
                      <Switch aria-label={`${c.name} in use`} checked={c.isActive} disabled={save.isPending} onCheckedChange={(v: boolean) => run({ id: c.id, isActive: v })} />
                    </>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) void run({ name: name.trim() }, () => setName(''));
          }}
        >
          <Input aria-label="New category" placeholder="New category" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" variant="outline" disabled={!name.trim() || save.isPending}>
            <Plus className="size-4" /> Add
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
