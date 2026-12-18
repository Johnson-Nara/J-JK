import React from 'react';
import { Shuffle, Users } from 'lucide-react';
import {
  CHARACTER_SELECTION_MODES,
  ORIGINAL_CHARACTERS,
  resolveCharacterSelection,
  type CharacterDoc,
  type CharacterSelectionMode,
} from '@/types/studio';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Checkbox } from '@/components/ui/controls';

interface CharacterCastSelectorProps {
  characters: CharacterDoc[];
  mode: CharacterSelectionMode;
  selectedCodes: string[];
  onModeChange: (mode: CharacterSelectionMode) => void;
  onSelectedCodesChange: (codes: string[]) => void;
  compact?: boolean;
}

export const CharacterCastSelector: React.FC<CharacterCastSelectorProps> = ({
  characters,
  mode,
  selectedCodes,
  onModeChange,
  onSelectedCodesChange,
  compact = false,
}) => {
  const roster = React.useMemo(() => {
    const map = new Map<string, CharacterDoc>();
    for (const c of characters) map.set(c.code.toUpperCase(), c);
    return ORIGINAL_CHARACTERS.map((orig) => {
      const saved = map.get(orig.code.toUpperCase());
      return {
        code: orig.code,
        name: saved?.name || orig.name,
        category: saved?.category || orig.category,
        referenceImageUrl: saved?.referenceImageUrl || orig.sheetUrl,
        enabled: saved?.enabled ?? true,
        catchphrase: saved?.catchphrase || orig.catchphrase,
      };
    });
  }, [characters]);

  const enabledCodes = React.useMemo(
    () => roster.filter((c) => c.enabled).map((c) => c.code),
    [roster],
  );

  const handleModeSelect = (nextMode: CharacterSelectionMode) => {
    onModeChange(nextMode);
    const resolved = resolveCharacterSelection(nextMode, selectedCodes, enabledCodes);
    onSelectedCodesChange(resolved);
  };

  const handleRerollRandom = () => {
    onModeChange('random');
    onSelectedCodesChange(resolveCharacterSelection('random', selectedCodes, enabledCodes));
  };

  const toggleCode = (code: string) => {
    const isSelected = selectedCodes.includes(code);
    let next = isSelected
      ? selectedCodes.filter((c) => c !== code)
      : [...selectedCodes, code];

    if (mode === 'j_friends' && !next.includes('J')) next = ['J', ...next];
    if (mode === 'siva_meera' || mode === 'jk_friends') {
      if (!next.includes('SIVA')) next = ['SIVA', ...next];
      if (!next.includes('MEERA')) next = ['MEERA', ...next];
    }
    if (next.length === 0) {
      const fallback = (['J', 'RAM', 'SIVA'] as const).filter((c) => enabledCodes.includes(c));
      next = fallback.length > 0 ? [...fallback] : ['J'];
    }

    if (mode === 'main' || mode === 'all' || mode === 'random') {
      onModeChange('custom');
    }
    onSelectedCodesChange(next);
  };

  const selectedNames = roster
    .filter((c) => selectedCodes.includes(c.code))
    .map((c) => c.name);

  return (
    <div className={compact ? 'space-y-2.5' : 'space-y-3 border-t border-border pt-4'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Users className="h-3.5 w-3.5 text-primary" />
          <Label className="text-xs font-medium text-foreground">
            Character Cast Selection
          </Label>
          <span className="text-[11px] text-muted-foreground">
            ({selectedNames.length} selected: {selectedNames.join(', ')})
          </span>
        </div>
        {mode === 'random' && (
          <Button type="button" variant="outline" size="sm" onClick={handleRerollRandom}>
            <Shuffle className="h-3.5 w-3.5" />
            Shuffle Cast
          </Button>
        )}
      </div>

      <Select value={mode} onValueChange={(v) => handleModeSelect(v as CharacterSelectionMode)}>
        <SelectTrigger className={compact ? 'h-9 text-xs' : ''}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {CHARACTER_SELECTION_MODES.map((m) => (
            <SelectItem key={m.id} value={m.id}>
              {m.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <div className={`grid gap-2 ${compact ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4'}`}>
        {roster.map((char) => {
          const checked = selectedCodes.includes(char.code);
          const lockedByMode =
            (mode === 'j_friends' && char.code === 'J') ||
            ((mode === 'siva_meera' || mode === 'jk_friends') &&
              (char.code === 'SIVA' || char.code === 'MEERA'));
          const disabled = !char.enabled && !checked;

          return (
            <label
              key={char.code}
              className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs transition-colors ${
                checked
                  ? 'border-primary bg-primary/5 text-foreground'
                  : 'border-border bg-background text-muted-foreground hover:text-foreground'
              } ${disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'}`}
              title={
                disabled
                  ? `${char.name} is disabled in Character Library`
                  : `${char.name} (${char.category}) — "${char.catchphrase}"`
              }
            >
              <Checkbox
                checked={checked}
                disabled={disabled || lockedByMode}
                onCheckedChange={() => {
                  if (!disabled && !lockedByMode) toggleCode(char.code);
                }}
              />
              <img
                src={char.referenceImageUrl}
                alt={char.name}
                className="h-6 w-6 rounded object-cover object-top bg-muted shrink-0"
              />
              <span className="truncate font-medium">
                {char.name}
                {char.category === 'Main' && (
                  <span className="ml-1 text-[10px] font-normal text-primary">•</span>
                )}
              </span>
            </label>
          );
        })}
      </div>
    </div>
  );
};
