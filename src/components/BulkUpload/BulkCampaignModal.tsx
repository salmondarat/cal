import React, { useState, useRef, useEffect } from 'react';
import { useEscapeClose } from '../../utils/useEscapeClose';
import {
  X,
  Layers,
  UploadCloud,
  Calendar,
  Clock,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Play,
  Film,
  Plus,
  ArrowRight,
  Server,
  FileSpreadsheet,
  Download,
  FolderOpen,
} from 'lucide-react';
import {
  MediaItem,
  PlatformId,
  ScheduledPost,
  BulkCampaignSeriesConfig,
} from '../../types';
import { ALL_PLATFORM_IDS, PLATFORMS } from '../../constants/platforms';
import { PlatformIcon } from '../PlatformIcon';
import {
  formatBytes,
  validateFileSize,
  processFileToMediaItem,
} from '../../utils/mediaUtils';
import { getAllStoredMedia, saveMediaItemToStorage } from '../../utils/mediaStorage';
import {
  parseBulkScheduleCsv,
  resolveCsvRowsToPosts,
  downloadBulkScheduleCsvTemplate,
} from '../../utils/csvBulkSchedule';
import { toUserMessage } from '../../utils/errorMessages';
import { friendlyErrorTitle } from '../../utils/explainError';

interface BulkCampaignModalProps {
  isOpen: boolean;
  onClose: () => void;
  onScheduleBulkPosts: (posts: ScheduledPost[]) => void;
  /** Media chosen outside the modal (e.g. library multi-select "bulk: one post each") */
  seedMedia?: MediaItem[];
}

export const BulkCampaignModal: React.FC<BulkCampaignModalProps> = ({
  isOpen,
  onClose,
  onScheduleBulkPosts,
  seedMedia,
}) => {
  useEscapeClose(isOpen, onClose);
  const [campaignName, setCampaignName] = useState('Q4 Product Innovation Blitz');
  const [selectedPlatforms, setSelectedPlatforms] = useState<PlatformId[]>([
    'instagram',
    'tiktok',
    'youtube',
  ]);
  const [startDate, setStartDate] = useState('2026-10-22');
  const [baseTime, setBaseTime] = useState('11:00');
  const [cadence, setCadence] = useState<'daily' | 'every-2-days' | 'mon-wed-fri' | 'weekly'>('daily');
  const [campaignHashtags, setCampaignHashtags] = useState<string[]>([
    '#RelateCRM',
    '#B2BProductivity',
    '#SalesAutomation',
  ]);
  const [hashtagInput, setHashtagInput] = useState('');

  // Media files queue
  const [mediaItems, setMediaItems] = useState<MediaItem[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const csvInputRef = useRef<HTMLInputElement>(null);

  // "Pick from server storage" browser
  const [serverBrowserOpen, setServerBrowserOpen] = useState(false);
  const [serverMedia, setServerMedia] = useState<MediaItem[]>([]);
  const [serverLoading, setServerLoading] = useState(false);
  const [serverFilter, setServerFilter] = useState('');
  const [serverTypeFilter, setServerTypeFilter] = useState<'all' | 'video' | 'image'>('all');
  const [serverSelection, setServerSelection] = useState<Record<string, boolean>>({});

  // CSV import for bulk scheduling
  const [csvParsed, setCsvParsed] = useState(false);
  const [csvPosts, setCsvPosts] = useState<ScheduledPost[]>([]);
  const [csvErrors, setCsvErrors] = useState<string[]>([]);
  const [csvUnmatched, setCsvUnmatched] = useState<string[]>([]);
  const [csvAmbiguities, setCsvAmbiguities] = useState<string[]>([]);
  const [stagedCsvPosts, setStagedCsvPosts] = useState<ScheduledPost[]>([]);

  // Guards "Pick from server storage": a slower, older getAllStoredMedia()
  // resolution must never overwrite a newer load.
  const serverLoadIdRef = useRef(0);

  // The modal stays mounted after close (KB 03 §1), so transient state must be
  // dropped on close — otherwise a reopen shows stale CSV rows staged for
  // scheduling and one footer click re-schedules them.
  useEffect(() => {
    if (!isOpen) {
      // Also invalidates any in-flight server-media load from the closed session.
      serverLoadIdRef.current++;
      setCsvParsed(false);
      setCsvPosts([]);
      setCsvErrors([]);
      setCsvUnmatched([]);
      setCsvAmbiguities([]);
      setStagedCsvPosts([]);
      setServerBrowserOpen(false);
      setServerMedia([]);
      setServerFilter('');
      setServerTypeFilter('all');
      setServerSelection({});
      setServerLoading(false);
      return;
    }
    // Opened with seeded media (library multi-select "bulk: one post each"):
    // merge the seed into the queue, deduped by id against what is already there.
    if (seedMedia?.length) {
      setMediaItems((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        const fresh = seedMedia.filter((m) => !seen.has(m.id));
        return fresh.length ? [...prev, ...fresh] : prev;
      });
    }
    // eslint note: seedMedia is intentionally not a dependency — re-seeding
    // should only happen when the modal (re)opens, not on every seed change.
  }, [isOpen]);

  if (!isOpen) return null;

  const togglePlatform = (pId: PlatformId) => {
    if (selectedPlatforms.includes(pId)) {
      if (selectedPlatforms.length > 1) {
        setSelectedPlatforms(selectedPlatforms.filter((p) => p !== pId));
      }
    } else {
      setSelectedPlatforms([...selectedPlatforms, pId]);
    }
  };

  const handleFilesAdded = async (files: FileList | File[]) => {
    setUploadError(null);
    setIsUploading(true);

    try {
      const newItems: MediaItem[] = [];
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const val = validateFileSize(file);
        if (!val.valid) {
          setUploadError(val.error || 'File exceeds 1GB limit');
          continue;
        }
        try {
          const item = await processFileToMediaItem(file);
          newItems.push(await saveMediaItemToStorage(item));
        } catch (err) {
          const raw = toUserMessage(err, 'the upload did not finish');
          setUploadError(`${file.name}: ${friendlyErrorTitle(raw) || raw}`);
        }
      }
      setMediaItems((prev) => [...prev, ...newItems]);
    } catch {
      setUploadError('Failed to process bulk upload files.');
    } finally {
      setIsUploading(false);
    }
  };

  const removeMediaItem = (id: string) => {
    setMediaItems(mediaItems.filter((m) => m.id !== id));
  };

  // ---------- Pick from server storage ----------
  const openServerBrowser = async () => {
    const loadId = ++serverLoadIdRef.current;
    setServerBrowserOpen(true);
    setServerLoading(true);
    setServerSelection({});
    try {
      const items = await getAllStoredMedia();
      // A newer open (or a close) invalidates this load.
      if (serverLoadIdRef.current === loadId) setServerMedia(items);
    } catch {
      if (serverLoadIdRef.current === loadId) setServerMedia([]);
    } finally {
      if (serverLoadIdRef.current === loadId) setServerLoading(false);
    }
  };

  // getAllStoredMedia falls back to IndexedDB/localStorage when the backend is
  // down; items from that fallback carry no serverManaged flag.
  const serverStorageUnreachable =
    serverMedia.length > 0 && !serverMedia.every((m) => m.serverManaged);

  const filteredServerMedia = serverMedia.filter((m) => {
    if (!m.name.toLowerCase().includes(serverFilter.toLowerCase())) return false;
    if (serverTypeFilter === 'video') return m.type.startsWith('video/');
    if (serverTypeFilter === 'image') return m.type.startsWith('image/');
    return true;
  });

  const selectedServerCount = filteredServerMedia.filter((m) => serverSelection[m.id]).length;

  const addSelectedServerMedia = () => {
    const existingIds = new Set(mediaItems.map((m) => m.id));
    // List order: server items already on the queue keep their slot, the new
    // ones follow in the order the browser shows them. Server items are
    // appended as-is — they already carry stable server URLs.
    const fresh = filteredServerMedia.filter(
      (m) => serverSelection[m.id] && !existingIds.has(m.id),
    );
    setMediaItems((prev) => [...prev, ...fresh]);
    setServerSelection({});
  };

  // ---------- CSV import for bulk scheduling ----------
  const handleImportCsv = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onerror = () => {
      setUploadError('The CSV file could not be read — try exporting it again and re-import.');
    };
    reader.onload = () => {
      const { rows, errors } = parseBulkScheduleCsv(String(reader.result ?? ''));
      const { posts, unmatched, ambiguities } = resolveCsvRowsToPosts(
        rows,
        mediaItems,
        campaignName,
        campaignHashtags,
        baseTime,
      );
      setCsvParsed(true);
      setCsvPosts(posts);
      setCsvErrors(errors);
      setCsvUnmatched([...new Set(unmatched.map((r) => r.media))]);
      setCsvAmbiguities(ambiguities);
      setStagedCsvPosts([]);
    };
    reader.readAsText(file);
  };

  const csvErrorCount = csvErrors.filter((s) => !s.startsWith('Warning:')).length;

  const addCsvToQueue = () => {
    setStagedCsvPosts(csvPosts);
  };

  const addHashtag = (tag: string) => {
    const clean = tag.trim().startsWith('#') ? tag.trim() : `#${tag.trim()}`;
    if (clean.length > 1 && !campaignHashtags.includes(clean)) {
      setCampaignHashtags([...campaignHashtags, clean]);
    }
    setHashtagInput('');
  };

  // Generate date based on cadence
  const calculatePostDate = (start: string, index: number): string => {
    const d = new Date(start);
    if (cadence === 'daily') {
      d.setDate(d.getDate() + index);
    } else if (cadence === 'every-2-days') {
      d.setDate(d.getDate() + index * 2);
    } else if (cadence === 'mon-wed-fri') {
      let count = 0;
      let curr = new Date(start);
      while (count < index) {
        curr.setDate(curr.getDate() + 1);
        const day = curr.getDay();
        if (day === 1 || day === 3 || day === 5) {
          count++;
        }
      }
      return curr.toISOString().split('T')[0];
    } else {
      d.setDate(d.getDate() + index * 7);
    }
    return d.toISOString().split('T')[0];
  };

  // Handle final generation and scheduling. `prebuilt` carries posts already
  // built from CSV rows (with their own dates/times/platforms); the default
  // cadence flow below is untouched.
  const handleScheduleAll = (prebuilt?: ScheduledPost[]) => {
    if (prebuilt) {
      if (prebuilt.length === 0) return;
      onScheduleBulkPosts(prebuilt);
      onClose();
      return;
    }

    if (mediaItems.length === 0) return;

    const newPosts: ScheduledPost[] = mediaItems.map((media, idx) => {
      const scheduledDate = calculatePostDate(startDate, idx);
      const isVideo = media.type.startsWith('video/');

      return {
        id: `campaign-post-${Date.now()}-${idx}`,
        title: `${campaignName} · Part ${idx + 1} (${media.name.split('.')[0]})`,
        campaignName,
        scheduledDate,
        scheduledTime: baseTime,
        platforms: selectedPlatforms,
        format: isVideo ? 'video' : 'image',
        media: [media],
        baseCaption: `${campaignName} series (Part ${idx + 1}/${mediaItems.length}): Exploring modern high-velocity sales workflows.`,
        baseHashtags: campaignHashtags,
        platformOverrides: {
          instagram: {
            caption: `${campaignName} (Part ${idx + 1}/${mediaItems.length}) - Tap link in bio for full episode breakdown!`,
            hashtags: [...campaignHashtags, '#ProductLaunch', '#B2B'],
            scheduledTime: baseTime,
            format: isVideo ? 'video' : 'image',
          },
          tiktok: {
            caption: `Part ${idx + 1}: When your B2B software is actually fast ⚡ #relate #tech`,
            hashtags: [...campaignHashtags, '#foryou', '#startuplife'],
            scheduledTime: '12:00',
            format: isVideo ? 'video' : 'image',
          },
          youtube: {
            caption: `${campaignName} - Episode ${idx + 1}: ${media.name}`,
            hashtags: ['#Shorts', ...campaignHashtags],
            scheduledTime: baseTime,
            format: 'video',
          },
        },
        status: 'scheduled',
        createdAt: new Date().toISOString(),
      };
    });

    onScheduleBulkPosts(newPosts);
    onClose();
  };

  const totalSize = mediaItems.reduce((acc, m) => acc + m.size, 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-[rgba(15,23,42,0.34)] backdrop-blur-[2px] animate-in fade-in duration-200">
      <div className="relative w-full max-w-4xl bg-white rounded-2xl shadow-[0_24px_64px_-16px_rgba(15,23,42,0.34)] border border-[#dde3ec] overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-neutral-200 flex items-center justify-between gap-4 bg-white">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-[8px] bg-[rgba(124,58,237,0.08)] border border-[rgba(124,58,237,0.2)] flex items-center justify-center text-[#6d28d9]">
              <Layers className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-[#0f172a] leading-none">
                Bulk Campaign Creator & Series Scheduler
              </h3>
              <p className="text-[11px] text-neutral-500 mt-0.5">
                Ingest batches of media and schedule an automated multi-day social campaign
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 text-neutral-400 hover:text-neutral-700 hover:bg-neutral-200/60 rounded-[8px] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 bg-[#fafbfd]">
          {/* Campaign Parameters */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 rounded-[8px] relate-card">
            <div>
              <label className="text-xs font-semibold text-[#0f172a] mb-1 block">
                Campaign Name
              </label>
              <input
                type="text"
                value={campaignName}
                onChange={(e) => setCampaignName(e.target.value)}
                placeholder="e.g. Q4 Launch Week or Customer Stories Blitz"
                className="w-full px-3 py-1.5 text-xs bg-white border border-neutral-200 rounded-[8px] focus:outline-none focus:ring-1 focus:ring-[#6d28d9]"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-[#0f172a] mb-1 block">
                Publishing Cadence
              </label>
              <select
                value={cadence}
                onChange={(e) => setCadence(e.target.value as any)}
                className="w-full px-3 py-1.5 text-xs bg-white border border-neutral-200 rounded-[8px]"
              >
                <option value="daily">Daily (Every 1 Day)</option>
                <option value="every-2-days">Every 2 Days</option>
                <option value="mon-wed-fri">Monday, Wednesday & Friday</option>
                <option value="weekly">Weekly (Every 7 Days)</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-semibold text-[#0f172a] mb-1 block">
                Series Start Date
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-3 py-1.5 text-xs bg-white border border-neutral-200 rounded-[8px]"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-[#0f172a] mb-1 block">
                Daily Post Time
              </label>
              <input
                type="time"
                value={baseTime}
                onChange={(e) => setBaseTime(e.target.value)}
                className="w-full px-3 py-1.5 text-xs bg-white border border-neutral-200 rounded-[8px]"
              />
            </div>
          </div>

          {/* Channels Selection */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-neutral-800">
              Broadcasting Channels
            </label>
            <div className="flex flex-wrap gap-2">
              {ALL_PLATFORM_IDS.map((pId) => {
                const isSelected = selectedPlatforms.includes(pId);
                return (
                  <button
                    key={pId}
                    type="button"
                    onClick={() => togglePlatform(pId)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] text-xs font-medium border transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-white border-[#6d28d9] text-neutral-900 shadow-2xs font-semibold'
                        : 'bg-white border-neutral-200 text-neutral-500 hover:text-neutral-900'
                    }`}
                  >
                    <PlatformIcon platform={pId} size={15} />
                    <span>{PLATFORMS[pId].name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Media Batch Ingestion (Up to 1 GB) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-neutral-800">
                Campaign Media Queue ({mediaItems.length} assets · {formatBytes(totalSize)})
              </label>
            </div>

            {uploadError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-[8px] text-xs text-red-700 flex items-center gap-2">
                <AlertCircle className="w-4 h-4" />
                <span>{uploadError}</span>
              </div>
            )}

            {/* Drop Zone */}
            <div
              onClick={() => fileInputRef.current?.click()}
              className="p-5 border-2 border-dashed border-neutral-300 rounded-[10px] bg-neutral-50/60 hover:bg-neutral-50 text-center cursor-pointer transition-colors"
            >
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="video/*,image/*"
                onChange={(e) => {
                  if (e.target.files) handleFilesAdded(e.target.files);
                }}
                className="hidden"
              />
              <UploadCloud className="w-7 h-7 text-[#6d28d9] mx-auto mb-1.5" />
              <div className="text-xs font-semibold text-neutral-800">
                Drop multiple videos or images here (each file up to 1 GB)
              </div>
              <div className="text-[11px] text-neutral-500 mt-0.5">
                Each file will be scheduled as a sequential post according to your cadence
              </div>
            </div>

            {/* Secondary ingest actions: server storage browser + CSV schedule */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (serverBrowserOpen) setServerBrowserOpen(false);
                  else void openServerBrowser();
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border rounded-[8px] transition-colors cursor-pointer ${
                  serverBrowserOpen
                    ? 'bg-[#f5f3ff] border-[#ddd6fe] text-[#6d28d9] font-semibold'
                    : 'bg-white border-neutral-200 text-neutral-700 hover:text-neutral-900'
                }`}
              >
                <Server className="w-3.5 h-3.5" />
                <span>Pick from server storage</span>
              </button>
              <button
                type="button"
                onClick={() => csvInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-neutral-200 text-neutral-700 hover:text-neutral-900 rounded-[8px] transition-colors cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Import CSV schedule</span>
              </button>
              <button
                type="button"
                onClick={downloadBulkScheduleCsvTemplate}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-neutral-200 text-neutral-700 hover:text-neutral-900 rounded-[8px] transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download CSV template</span>
              </button>
            </div>

            <input
              ref={csvInputRef}
              type="file"
              accept=".csv,text/csv"
              onChange={handleImportCsv}
              className="hidden"
            />

            {/* Server storage browser (inline, not a new window) */}
            {serverBrowserOpen && (
              <div className="border border-neutral-200 rounded-[10px] bg-white p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-neutral-800">
                    <FolderOpen className="w-3.5 h-3.5 text-[#6d28d9]" />
                    <span>Server storage ({filteredServerMedia.length} shown)</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setServerBrowserOpen(false)}
                    className="px-2 py-0.5 text-[11px] text-neutral-500 hover:text-neutral-800 rounded-[6px]"
                  >
                    Close
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={serverFilter}
                    onChange={(e) => setServerFilter(e.target.value)}
                    placeholder="Filter by name…"
                    className="flex-1 px-2.5 py-1 text-xs bg-white border border-neutral-200 rounded-[8px] focus:outline-none focus:ring-1 focus:ring-[#6d28d9]"
                  />
                  {(['all', 'video', 'image'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setServerTypeFilter(t)}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded-[6px] border transition-all cursor-pointer ${
                        serverTypeFilter === t
                          ? 'bg-[#f5f3ff] border-[#ddd6fe] text-[#6d28d9] font-semibold'
                          : 'bg-white border-neutral-200 text-neutral-500 hover:text-neutral-900'
                      }`}
                    >
                      {t === 'all' ? 'All' : t === 'video' ? 'Videos' : 'Images'}
                    </button>
                  ))}
                </div>

                {serverStorageUnreachable && (
                  <div className="p-2 bg-amber-50 border border-amber-200 rounded-[8px] text-[11px] text-amber-700">
                    Server storage unreachable — showing local copies
                  </div>
                )}

                {serverLoading ? (
                  <div className="py-6 text-center text-xs text-neutral-500">
                    Loading server media…
                  </div>
                ) : filteredServerMedia.length === 0 ? (
                  <div className="py-6 text-center text-xs text-neutral-500">
                    No media found on the server yet — drop files above or upload from the media library.
                  </div>
                ) : (
                  <div className="border border-neutral-200 rounded-[8px] divide-y divide-neutral-100 max-h-56 overflow-y-auto">
                    {filteredServerMedia.map((item) => (
                      <label
                        key={item.id}
                        className="p-2 flex items-center gap-2.5 text-xs cursor-pointer hover:bg-neutral-50"
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(serverSelection[item.id])}
                          onChange={(e) =>
                            setServerSelection((prev) => ({
                              ...prev,
                              [item.id]: e.target.checked,
                            }))
                          }
                          className="w-3.5 h-3.5 accent-[#6d28d9] shrink-0"
                        />
                        <div className="w-10 h-7 rounded-[4px] bg-neutral-900 shrink-0 overflow-hidden relative">
                          {item.type.startsWith('video/') ? (
                            <div className="w-full h-full flex items-center justify-center">
                              <Play className="w-3 h-3 text-white fill-white" />
                            </div>
                          ) : (
                            <img
                              src={item.url}
                              alt="preview"
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-neutral-900 truncate">{item.name}</div>
                          <div className="text-[10px] text-neutral-400 font-mono truncate">
                            {item.type} · {formatBytes(item.size)}
                            {item.folderDate ? ` · ${item.folderDate}` : ''}
                          </div>
                        </div>
                      </label>
                    ))}
                  </div>
                )}

                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-neutral-500">
                    {selectedServerCount} selected
                  </span>
                  <button
                    type="button"
                    disabled={selectedServerCount === 0}
                    onClick={addSelectedServerMedia}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#6d28d9] hover:bg-[#5b21b6] disabled:opacity-50 disabled:cursor-not-allowed rounded-[8px] transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add {selectedServerCount} selected</span>
                  </button>
                </div>
              </div>
            )}

            {/* CSV schedule summary */}
            {csvParsed && (
              <div className="border border-neutral-200 rounded-[10px] bg-white p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <span className="font-semibold text-neutral-800">
                    CSV schedule · {csvPosts.length} rows ready · {csvErrorCount} errors
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={csvPosts.length === 0}
                      onClick={addCsvToQueue}
                      className="px-3 py-1.5 text-xs font-medium text-neutral-700 bg-white border border-neutral-200 rounded-[8px] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                    >
                      Add to queue
                    </button>
                    <button
                      type="button"
                      disabled={csvPosts.length === 0}
                      onClick={() => handleScheduleAll(csvPosts)}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-[#6d28d9] hover:bg-[#5b21b6] disabled:opacity-50 disabled:cursor-not-allowed rounded-[8px] transition-colors cursor-pointer"
                    >
                      Schedule directly
                    </button>
                  </div>
                </div>

                {stagedCsvPosts.length > 0 && (
                  <div className="p-2 bg-[#f5f3ff] border border-[#ddd6fe] rounded-[8px] text-[11px] text-[#6d28d9]">
                    {stagedCsvPosts.length} CSV rows staged — "Schedule Campaign Series" below will schedule them.
                  </div>
                )}

                {csvErrors.map((err, i) =>
                  err.startsWith('Warning:') ? (
                    <div
                      key={`w-${i}`}
                      className="p-2 bg-amber-50 border border-amber-200 rounded-[8px] text-[11px] text-amber-700"
                    >
                      {err}
                    </div>
                  ) : (
                    <div
                      key={`e-${i}`}
                      className="p-2 bg-red-50 border border-red-200 rounded-[8px] text-[11px] text-red-700"
                    >
                      {err}
                    </div>
                  ),
                )}

                {csvAmbiguities.length > 0 && (
                  <div className="p-2 bg-amber-50 border border-amber-200 rounded-[8px] text-[11px] text-amber-700">
                    {csvAmbiguities.map((a, i) => (
                      <div key={`a-${i}`}>{a}</div>
                    ))}
                  </div>
                )}

                {csvUnmatched.length > 0 && (
                  <div className="p-2 bg-amber-50 border border-amber-200 rounded-[8px] text-[11px] text-amber-700">
                    Not in the media queue yet: {csvUnmatched.join(', ')}
                  </div>
                )}
              </div>
            )}

            {/* Media Queue Table */}
            {mediaItems.length > 0 && (
              <div className="border border-neutral-200 rounded-[8px] bg-white divide-y divide-neutral-100 max-h-56 overflow-y-auto">
                {mediaItems.map((item, idx) => (
                  <div
                    key={item.id}
                    className="p-2.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-6 h-6 rounded-full bg-neutral-100 text-neutral-700 font-mono font-bold text-[11px] flex items-center justify-center shrink-0">
                        {idx + 1}
                      </div>

                      <div className="w-10 h-7 rounded-[4px] bg-neutral-900 shrink-0 overflow-hidden relative">
                        {item.type.startsWith('video/') ? (
                          <div className="w-full h-full flex items-center justify-center">
                            <Play className="w-3 h-3 text-white fill-white" />
                          </div>
                        ) : (
                          <img
                            src={item.url}
                            alt="preview"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        )}
                      </div>

                      <div className="min-w-0">
                        <div className="font-semibold text-neutral-900 truncate">
                          {item.name}
                        </div>
                        <div className="text-[10px] text-neutral-400 font-mono">
                          {calculatePostDate(startDate, idx)} at {baseTime} · {formatBytes(item.size)}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => removeMediaItem(item.id)}
                      className="p-1 text-neutral-400 hover:text-red-500 rounded"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Hashtag template */}
          <div>
            <label className="text-xs font-semibold text-neutral-800 mb-1 block">
              Campaign Hashtags
            </label>
            <div className="flex items-center gap-2 mb-2">
              <input
                type="text"
                value={hashtagInput}
                onChange={(e) => setHashtagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addHashtag(hashtagInput);
                  }
                }}
                placeholder="Add tag and hit Enter..."
                className="flex-1 px-3 py-1 text-xs bg-white border border-neutral-200 rounded-[8px]"
              />
              <button
                type="button"
                onClick={() => addHashtag(hashtagInput)}
                className="px-3 py-1 text-xs font-medium text-neutral-700 bg-white border border-neutral-200 rounded-[8px]"
              >
                Add
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {campaignHashtags.map((tag) => (
                <span
                  key={tag}
                  className="px-2 py-0.5 text-[11px] font-mono text-[#6d28d9] bg-[#f5f3ff] border border-[#ddd6fe] rounded-[6px]"
                >
                  {tag}
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-neutral-200 flex items-center justify-between bg-white">
          <div className="text-xs text-neutral-500 font-mono">
            {mediaItems.length} posts will be generated across {selectedPlatforms.length} channels
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-3.5 py-1.5 text-xs font-medium text-neutral-700 bg-white border border-neutral-200 rounded-[8px]"
            >
              Cancel
            </button>
            <button
              disabled={
                stagedCsvPosts.length === 0 ? mediaItems.length === 0 : false
              }
              onClick={() =>
                handleScheduleAll(stagedCsvPosts.length > 0 ? stagedCsvPosts : undefined)
              }
              className="px-4 py-1.5 text-xs font-semibold text-white bg-[#6d28d9] hover:bg-[#5b21b6] disabled:opacity-50 disabled:cursor-not-allowed rounded-[8px] transition-colors shadow-xs flex items-center gap-1.5 cursor-pointer"
            >
              <span>
                {stagedCsvPosts.length > 0
                  ? `Schedule ${stagedCsvPosts.length} CSV rows`
                  : 'Schedule Campaign Series'}
              </span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
