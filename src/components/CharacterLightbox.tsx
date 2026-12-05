import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Lock } from 'lucide-react';

export function CharacterLightbox({
  open,
  onOpenChange,
  title,
  subtitle,
  imageUrl,
  traits,
  swatches,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  subtitle: string;
  imageUrl: string;
  traits?: string;
  swatches?: Array<{ label: string; hex: string }>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto p-6">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-primary" />
            {title}
          </DialogTitle>
          <DialogDescription>{subtitle}</DialogDescription>
        </DialogHeader>
        <div className="rounded-lg border border-border bg-[#F8F8FA] p-2 overflow-hidden">
          <img
            src={imageUrl}
            alt={title}
            referrerPolicy="no-referrer"
            className="w-full h-auto max-h-[62vh] object-contain rounded"
          />
        </div>
        {traits && (
          <p className="text-xs leading-relaxed text-muted-foreground">{traits}</p>
        )}
        {swatches && swatches.length > 0 && (
          <div className="flex flex-wrap items-center gap-5 pt-2 border-t border-border">
            {swatches.map((s) => (
              <div key={s.label} className="flex items-center gap-2 text-xs">
                <span
                  className="h-4 w-4 rounded border border-black/15 shrink-0"
                  style={{ backgroundColor: s.hex }}
                />
                <span className="font-medium text-foreground">{s.label}</span>
                <span className="font-mono text-muted-foreground">{s.hex}</span>
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
