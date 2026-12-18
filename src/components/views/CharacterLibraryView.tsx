import React, { useMemo, useRef, useState } from 'react';
import {
  Check,
  Edit3,
  Eye,
  Lock,
  Quote,
  Sparkles,
  Upload,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import {
  ENGLISH_VOICE_PRESETS_J,
  ENGLISH_VOICE_PRESETS_JK,
  ORIGINAL_CHARACTERS,
  TAMIL_VOICE_PRESETS_J,
  TAMIL_VOICE_PRESETS_JK,
  type CharacterDoc,
} from '@/types/studio';
import { apiUploadCharacterRef } from '@/lib/api';
import { updateCharacterDetails } from '@/lib/firestore';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/controls';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/input';

interface CharacterLibraryViewProps {
  characters: CharacterDoc[];
  onCharacterUpdated: (updated: CharacterDoc) => void;
  notify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

const ALL_ENGLISH_VOICES = Array.from(
  new Set([...ENGLISH_VOICE_PRESETS_J, ...ENGLISH_VOICE_PRESETS_JK]),
);
const ALL_TAMIL_VOICES = Array.from(
  new Set([
    ...TAMIL_VOICE_PRESETS_J,
    ...TAMIL_VOICE_PRESETS_JK,
    'Puck (Tamil Energetic)',
    'Orus (Tamil Warm & Calm)',
    'Kore (Tamil Cheerful)',
    'Zephyr (Tamil Elegant)',
    'Charon (Tamil Deadpan)',
  ]),
);

export const CharacterLibraryView: React.FC<CharacterLibraryViewProps> = ({
  characters,
  onCharacterUpdated,
  notify,
}) => {
  const [filterCategory, setFilterCategory] = useState<'all' | 'Main' | 'Supporting'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<{ url: string; title: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadingField, setUploadingField] = useState<'reference' | 'pose' | null>(null);

  const [draft, setDraft] = useState<{
    name: string;
    role: string;
    relationship: string;
    personality: string;
    comedyStyle: string;
    catchphrase: string;
    visualTraits: string;
    englishVoice: string;
    tamilVoice: string;
  }>({
    name: '',
    role: '',
    relationship: '',
    personality: '',
    comedyStyle: '',
    catchphrase: '',
    visualTraits: '',
    englishVoice: 'Fenrir',
    tamilVoice: 'Fenrir (Tamil Conversational)',
  });

  const refInputRef = useRef<HTMLInputElement | null>(null);
  const poseInputRef = useRef<HTMLInputElement | null>(null);

  const enrichedCharacters = useMemo(() => {
    const orderMap = new Map(ORIGINAL_CHARACTERS.map((o, i) => [o.code, i]));
    return [...characters]
      .filter((c) => c.code !== 'JK')
      .map((c) => {
        const canonical = ORIGINAL_CHARACTERS.find((o) => o.code === c.code);
        return {
          ...c,
          category: c.category || canonical?.category || 'Supporting',
          relationship: c.relationship || canonical?.relationship || '',
          personality: c.personality || canonical?.personality || '',
          comedyStyle: c.comedyStyle || canonical?.comedyStyle || '',
          catchphrase: c.catchphrase || canonical?.catchphrase || '',
          poseSheetUrl: c.poseSheetUrl || canonical?.poseSheetUrl || c.referenceImageUrl,
          enabled: c.enabled ?? true,
          swatches: canonical?.swatches || [],
        };
      })
      .sort((a, b) => {
        const oa = orderMap.get(a.code as (typeof ORIGINAL_CHARACTERS)[number]['code']) ?? 99;
        const ob = orderMap.get(b.code as (typeof ORIGINAL_CHARACTERS)[number]['code']) ?? 99;
        return oa - ob;
      });
  }, [characters]);

  const visibleCharacters = useMemo(() => {
    if (filterCategory === 'all') return enrichedCharacters;
    return enrichedCharacters.filter((c) => c.category === filterCategory);
  }, [enrichedCharacters, filterCategory]);

  const activeChar = useMemo(
    () => enrichedCharacters.find((c) => c.id === selectedId) || null,
    [enrichedCharacters, selectedId],
  );

  const beginEdit = (char: (typeof enrichedCharacters)[number]) => {
    setSelectedId(char.id);
    setEditingId(char.id);
    setDraft({
      name: char.name,
      role: char.role,
      relationship: char.relationship,
      personality: char.personality,
      comedyStyle: char.comedyStyle,
      catchphrase: char.catchphrase,
      visualTraits: char.visualTraits,
      englishVoice: char.englishVoice,
      tamilVoice: char.tamilVoice,
    });
  };

  const handleToggleEnabled = async (char: (typeof enrichedCharacters)[number]) => {
    const nextEnabled = !char.enabled;
    try {
      await updateCharacterDetails(char.id, { enabled: nextEnabled });
      onCharacterUpdated({ ...char, enabled: nextEnabled });
      notify(
        `${char.name} ${nextEnabled ? 'enabled for stories & Shorts.' : 'disabled from auto cast selection.'}`,
        'success',
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update character status.', 'error');
    }
  };

  const handleSaveDetails = async () => {
    if (!activeChar) return;
    if (!draft.name.trim()) {
      notify('Character name cannot be empty.', 'error');
      return;
    }
    setSaving(true);
    try {
      await updateCharacterDetails(activeChar.id, draft);
      onCharacterUpdated({ ...activeChar, ...draft });
      setEditingId(null);
      notify(`${draft.name} updated and synced for future scripts & prompts.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save character details.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleImageUpload = async (
    file: File,
    kind: 'reference' | 'pose',
    char: (typeof enrichedCharacters)[number],
  ) => {
    if (!file.type.startsWith('image/')) {
      notify('Please select a PNG, JPG, or WebP image file.', 'error');
      return;
    }
    setUploadingField(kind);
    try {
      const uploaded = await apiUploadCharacterRef(file, char.code, kind);
      const patch =
        kind === 'reference'
          ? { referenceImageUrl: uploaded.url }
          : { poseSheetUrl: uploaded.url };
      await updateCharacterDetails(char.id, patch);
      onCharacterUpdated({ ...char, ...patch });
      notify(
        `${char.name} ${kind === 'reference' ? 'reference image' : 'pose sheet'} updated and stored for prompts.`,
        'success',
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Image upload failed.', 'error');
    } finally {
      setUploadingField(null);
    }
  };

  const handleResetToDefault = async (char: (typeof enrichedCharacters)[number]) => {
    const canonical = ORIGINAL_CHARACTERS.find((o) => o.code === char.code);
    if (!canonical) return;
    setSaving(true);
    try {
      const patch = {
        referenceImageUrl: canonical.sheetUrl,
        poseSheetUrl: canonical.poseSheetUrl || canonical.sheetUrl,
        visualTraits: canonical.visualTraits,
      };
      await updateCharacterDetails(char.id, patch);
      onCharacterUpdated({ ...char, ...patch });
      setDraft((prev) => ({ ...prev, visualTraits: canonical.visualTraits }));
      notify(`${char.name} restored to original approved model sheet.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not restore default sheet.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const enabledCount = enrichedCharacters.filter((c) => c.enabled).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-semibold tracking-tight text-foreground">
            Character Library
          </h2>
          <p className="text-sm text-muted-foreground mt-1">
            {enrichedCharacters.length} permanent studio characters ({enabledCount} active).
            All cast traits, catchphrases, voices, and reference sheets feed directly into stories,
            scripts, Shorts, and animation prompts.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {(['all', 'Main', 'Supporting'] as const).map((tab) => (
            <Button
              key={tab}
              type="button"
              size="sm"
              variant={filterCategory === tab ? 'default' : 'outline'}
              onClick={() => setFilterCategory(tab)}
            >
              {tab === 'all' ? `All (${enrichedCharacters.length})` : tab}
            </Button>
          ))}
        </div>
      </div>

      {/* Note distinguishing Three Engineers trio, Siva & Meera, Priyanka, and Senior Crush */}
      <div className="rounded-xl border border-border bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground flex items-center gap-2">
        <Sparkles className="h-3.5 w-3.5 text-primary shrink-0" />
        <span>
          <strong className="text-foreground">Triple Circuit Cast Lock:</strong> Three Engineers{' '}
          <strong className="text-foreground">John (J), Ram &amp; Siva</strong> lead the comedy, alongside{' '}
          <strong className="text-foreground">Meera</strong> (Siva&apos;s girlfriend),{' '}
          <strong className="text-foreground">Priyanka</strong> (floral dress &amp; headphones), and{' '}
          <strong className="text-foreground">Senior Crush</strong> (maroon traditional gown).
        </span>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Character Cards Grid */}
        <div className={activeChar ? 'xl:col-span-7 grid grid-cols-1 md:grid-cols-2 gap-4' : 'xl:col-span-12 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4'}>
          {visibleCharacters.map((char) => {
            const isSelected = activeChar?.id === char.id;
            return (
              <Card
                key={char.id}
                className={`overflow-hidden transition-colors ${
                  isSelected ? 'ring-2 ring-primary border-primary' : ''
                } ${!char.enabled ? 'opacity-70' : ''}`}
              >
                <div className="relative bg-muted/30 border-b border-border">
                  <button
                    type="button"
                    onClick={() =>
                      setLightboxUrl({ url: char.referenceImageUrl, title: `${char.name} — Model Sheet` })
                    }
                    className="block w-full aspect-[16/10] overflow-hidden cursor-zoom-in group"
                    title="Click to zoom model sheet"
                  >
                    <img
                      src={char.referenceImageUrl}
                      alt={`${char.name} model sheet`}
                      className="w-full h-full object-contain bg-white p-1.5 transition-transform group-hover:scale-[1.02]"
                    />
                  </button>
                  <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                    <span
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                        char.category === 'Main'
                          ? 'bg-primary text-primary-foreground'
                          : 'bg-background/95 text-foreground border border-border'
                      }`}
                    >
                      {char.category === 'Main' && <Lock className="h-2.5 w-2.5" />}
                      {char.category}
                    </span>
                  </div>
                </div>

                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <CardTitle className="text-base truncate">{char.name}</CardTitle>
                      <CardDescription className="text-xs line-clamp-1">
                        {char.relationship || char.role}
                      </CardDescription>
                    </div>
                    <label
                      className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground cursor-pointer shrink-0 pt-0.5"
                      title="Enable or disable character in story selection"
                    >
                      <Checkbox
                        checked={char.enabled}
                        onCheckedChange={() => void handleToggleEnabled(char)}
                      />
                      <span>{char.enabled ? 'On' : 'Off'}</span>
                    </label>
                  </div>
                </CardHeader>

                <CardContent className="space-y-2.5 text-xs">
                  <p className="text-muted-foreground line-clamp-2">
                    <span className="font-medium text-foreground">Personality:</span>{' '}
                    {char.personality}
                  </p>
                  <p className="text-muted-foreground line-clamp-2">
                    <span className="font-medium text-foreground">Comedy:</span>{' '}
                    {char.comedyStyle}
                  </p>
                  {char.catchphrase && (
                    <div className="rounded-md bg-muted/50 px-2.5 py-1.5 flex items-start gap-1.5 text-foreground">
                      <Quote className="h-3 w-3 text-primary shrink-0 mt-0.5" />
                      <span className="italic">&ldquo;{char.catchphrase}&rdquo;</span>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-muted-foreground">
                    <span className="inline-flex items-center gap-1 truncate">
                      <Volume2 className="h-3 w-3 shrink-0" />
                      {char.tamilVoice.split(' ')[0]} / {char.englishVoice}
                    </span>
                    {char.swatches.length > 0 && (
                      <span className="flex items-center gap-1 shrink-0">
                        {char.swatches.map((sw) => (
                          <span
                            key={sw.label}
                            title={sw.label}
                            className="h-3 w-3 rounded-full border border-border"
                            style={{ backgroundColor: sw.hex }}
                          />
                        ))}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2 pt-2 border-t border-border">
                    <Button
                      type="button"
                      size="sm"
                      variant={isSelected && editingId !== char.id ? 'default' : 'outline'}
                      className="flex-1"
                      onClick={() => {
                        setSelectedId(char.id);
                        setEditingId(null);
                      }}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Details
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="flex-1"
                      onClick={() => beginEdit(char)}
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Edit
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>

        {/* Character Detail / Editor Panel */}
        {activeChar && (
          <Card className="xl:col-span-5 sticky top-6">
            <CardHeader className="pb-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Users className="h-4 w-4 text-primary" />
                    {activeChar.name}
                  </CardTitle>
                  <CardDescription>{activeChar.category} Character · {activeChar.role}</CardDescription>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setSelectedId(null);
                    setEditingId(null);
                  }}
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            </CardHeader>

            <CardContent className="space-y-4">
              {/* Reference Image & Pose Sheet Upload */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-[11px] text-muted-foreground">Reference Image</Label>
                  <button
                    type="button"
                    onClick={() =>
                      setLightboxUrl({
                        url: activeChar.referenceImageUrl,
                        title: `${activeChar.name} — Reference Image`,
                      })
                    }
                    className="w-full aspect-square rounded-lg border border-border bg-white overflow-hidden cursor-zoom-in"
                  >
                    <img
                      src={activeChar.referenceImageUrl}
                      alt={activeChar.name}
                      className="w-full h-full object-contain p-1"
                    />
                  </button>
                  <input
                    ref={refInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) void handleImageUpload(f, 'reference', activeChar);
                    }}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="w-full text-[11px]"
                    disabled={uploadingField !== null}
                    onClick={() => refInputRef.current?.click()}
                  >
                    <Upload className="h-3 w-3" />
                    {uploadingField === 'reference' ? 'Uploading...' : 'Replace Ref'}
                  </Button>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-[11px] text-muted-foreground">Pose Sheet</Label>
                  <button
                    type="button"
                    onClick={() =>
                      setLightboxUrl({
                        url: activeChar.poseSheetUrl || activeChar.referenceImageUrl,
                        title: `${activeChar.name} — Pose Sheet`,
                      })
                    }
                    className="w-full aspect-square rounded-lg border border-border bg-white overflow-hidden cursor-zoom-in"
                  >
                    <img
                      src={activeChar.poseSheetUrl || activeChar.referenceImageUrl}
                      alt={`${activeChar.name} pose sheet`}
                      className="w-full h-full object-contain p-1"
                    />
                  </button>
                  <input
                    ref={poseInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) void handleImageUpload(f, 'pose', activeChar);
                    }}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="w-full text-[11px]"
                    disabled={uploadingField !== null}
                    onClick={() => poseInputRef.current?.click()}
                  >
                    <Upload className="h-3 w-3" />
                    {uploadingField === 'pose' ? 'Uploading...' : 'Upload Pose Sheet'}
                  </Button>
                </div>
              </div>

              {editingId === activeChar.id ? (
                <div className="space-y-3 border-t border-border pt-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label className="text-xs">Name</Label>
                      <Input
                        value={draft.name}
                        onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Catchphrase</Label>
                      <Input
                        value={draft.catchphrase}
                        onChange={(e) => setDraft({ ...draft, catchphrase: e.target.value })}
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Role</Label>
                    <Input
                      value={draft.role}
                      onChange={(e) => setDraft({ ...draft, role: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Relationship</Label>
                    <Input
                      value={draft.relationship}
                      onChange={(e) => setDraft({ ...draft, relationship: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Personality</Label>
                    <Textarea
                      rows={2}
                      value={draft.personality}
                      onChange={(e) => setDraft({ ...draft, personality: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Comedy Role / Style</Label>
                    <Textarea
                      rows={2}
                      value={draft.comedyStyle}
                      onChange={(e) => setDraft({ ...draft, comedyStyle: e.target.value })}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label className="text-xs">Tamil Voice</Label>
                      <Select
                        value={draft.tamilVoice}
                        onValueChange={(v) => setDraft({ ...draft, tamilVoice: v })}
                      >
                        <SelectTrigger className="h-9 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {ALL_TAMIL_VOICES.map((v) => (
                            <SelectItem key={v} value={v}>
                              {v}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">English Voice</Label>
                      <Select
                        value={draft.englishVoice}
                        onValueChange={(v) => setDraft({ ...draft, englishVoice: v })}
                      >
                        <SelectTrigger className="h-9 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {ALL_ENGLISH_VOICES.map((v) => (
                            <SelectItem key={v} value={v}>
                              {v}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Locked Visual Prompt Traits</Label>
                    <Textarea
                      rows={3}
                      value={draft.visualTraits}
                      onChange={(e) => setDraft({ ...draft, visualTraits: e.target.value })}
                    />
                  </div>
                  <div className="flex items-center gap-2 pt-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={saving}
                      onClick={() => void handleSaveDetails()}
                    >
                      <Check className="h-3.5 w-3.5" />
                      {saving ? 'Saving...' : 'Save Changes'}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setEditingId(null)}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="ml-auto text-xs"
                      disabled={saving}
                      onClick={() => void handleResetToDefault(activeChar)}
                    >
                      Restore Default Sheet
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3 border-t border-border pt-3 text-xs">
                  <div>
                    <p className="font-medium text-foreground">Relationship</p>
                    <p className="text-muted-foreground mt-0.5">{activeChar.relationship}</p>
                  </div>
                  <div>
                    <p className="font-medium text-foreground">Personality</p>
                    <p className="text-muted-foreground mt-0.5">{activeChar.personality}</p>
                  </div>
                  <div>
                    <p className="font-medium text-foreground">Comedy Role</p>
                    <p className="text-muted-foreground mt-0.5">{activeChar.comedyStyle}</p>
                  </div>
                  <div>
                    <p className="font-medium text-foreground">Signature Catchphrase</p>
                    <p className="text-foreground italic mt-0.5">&ldquo;{activeChar.catchphrase}&rdquo;</p>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <p className="font-medium text-foreground">Tamil Voice</p>
                      <p className="font-mono text-muted-foreground mt-0.5">{activeChar.tamilVoice}</p>
                    </div>
                    <div>
                      <p className="font-medium text-foreground">English Voice</p>
                      <p className="font-mono text-muted-foreground mt-0.5">{activeChar.englishVoice}</p>
                    </div>
                  </div>
                  <div>
                    <p className="font-medium text-foreground">Visual Reference Lock (Prompt Spec)</p>
                    <p className="text-muted-foreground mt-0.5 leading-relaxed">
                      {activeChar.visualTraits}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 pt-2">
                    <Button type="button" size="sm" onClick={() => beginEdit(activeChar)}>
                      <Edit3 className="h-3.5 w-3.5" />
                      Edit Character Details
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleToggleEnabled(activeChar)}
                    >
                      {activeChar.enabled ? 'Disable in Cast' : 'Enable in Cast'}
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </div>

      {/* Full-size Model Sheet Lightbox */}
      {lightboxUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
          onClick={() => setLightboxUrl(null)}
        >
          <div
            className="max-w-5xl w-full bg-white rounded-xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-border bg-background">
              <span className="font-display text-sm font-semibold text-foreground">
                {lightboxUrl.title}
              </span>
              <Button type="button" size="sm" variant="ghost" onClick={() => setLightboxUrl(null)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="p-3 bg-white flex items-center justify-center max-h-[82vh] overflow-auto">
              <img
                src={lightboxUrl.url}
                alt={lightboxUrl.title}
                className="max-h-[78vh] w-auto object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
