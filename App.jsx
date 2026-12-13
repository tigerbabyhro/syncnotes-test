import React, { useState, useEffect, useRef } from 'react';
import { supabase } from './supabaseClient';
import {
  Plus, Minus, Archive, LayoutGrid, StickyNote, LogOut, Trash2, RotateCcw,
  Clock, Undo2, Redo2, PenTool, MousePointer, FolderPlus, GripVertical,
  Settings, WifiOff, Layers, Bold, Italic, Underline, ChevronDown
} from 'lucide-react';

const uid = () => Math.random().toString(36).slice(2, 10);

const defaultBoardData = () => ({ notes: [], strokes: [] });

const defaultTableData = () => ({
  colHeaders: ['Column 1', 'Column 2', 'Column 3'],
  rowHeaders: ['Row 1', 'Row 2', 'Row 3', 'Row 4', 'Row 5', 'Row 6', 'Row 7'],
  cells: {},
  cellColors: {},
  textColor: '#111827',
  fontSize: 14
});

const initialWorkspace = () => ({
  groups: [],
  tabs: [
    { id: 'tab-board-1', title: 'Main Board', type: 'board', groupId: null, data: defaultBoardData() },
    { id: 'tab-table-1', title: '7×3 Table', type: 'table', groupId: null, data: defaultTableData() }
  ],
  archive: []
});

const clampZoom = (val) => Math.min(5.0, Math.max(0.25, Number(val.toFixed(3))));

const PRESET_NOTE_COLORS = [
  { label: 'Yellow', value: '#fef08a' },
  { label: 'Green', value: '#bbf7d0' },
  { label: 'Blue', value: '#bfdbfe' },
  { label: 'Red', value: '#fecaca' }
];

const noteToHtml = (note) => {
  if (note.htmlContent !== undefined) return note.htmlContent;
  return (note.content || '')
    .split('\n')
    .map((line) =>
      line ? `<div>${line.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</div>` : '<div><br></div>'
    )
    .join('');
};

function StickyNoteEditor({
  note,
  editorPadding,
  onRegisterRef,
  onFocusNote,
  onInputNote,
  onKeyDownNote,
  onBlurNote
}) {
  const elRef = useRef(null);
  const targetHtml = noteToHtml(note);

  useEffect(() => {
    onRegisterRef(note.id, elRef.current);
    return () => onRegisterRef(note.id, null);
  }, [note.id, onRegisterRef]);

  useEffect(() => {
    const el = elRef.current;
    if (!el) return;
    if (document.activeElement !== el && el.innerHTML !== targetHtml) {
      el.innerHTML = targetHtml;
    }
  }, [targetHtml, note.id]);

  return (
    <div
      ref={elRef}
      contentEditable
      suppressContentEditableWarning
      autoCorrect="off"
      autoCapitalize="off"
      spellCheck={false}
      data-sticky-editor="true"
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
      onFocus={(e) => onFocusNote(e, note)}
      onInput={(e) => onInputNote(e, note)}
      onKeyDown={(e) => onKeyDownNote(e, note)}
      onBlur={(e) => onBlurNote(e, note)}
      style={{
        ...styles.noteRichEditor,
        padding: editorPadding,
        color: note.text_color,
        fontSize: note.font_size
      }}
    />
  );
}

const parsePointsList = (stroke) => {
  if (Array.isArray(stroke.points) && stroke.points.length > 0) {
    if (typeof stroke.points[0] === 'string') {
      return stroke.points
        .map((pair) => pair.split(',').map(Number))
        .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
        .map(([x, y]) => ({ x, y }));
    }
    return stroke.points.filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y));
  }
  if (typeof stroke.pointsStr === 'string' && stroke.pointsStr.trim()) {
    return stroke.pointsStr
      .trim()
      .split(/\s+/)
      .map((pair) => pair.split(',').map(Number))
      .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
      .map(([x, y]) => ({ x, y }));
  }
  return [];
};

const getStrokeBounds = (stroke) => {
  const pts = parsePointsList(stroke);
  if (!pts.length) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
};

const translateStroke = (stroke, dx, dy) => {
  const pts = parsePointsList(stroke);
  const shifted = pts.map((p) => ({
    x: Math.max(0, Math.round(p.x + dx)),
    y: Math.max(0, Math.round(p.y + dy))
  }));
  return {
    ...stroke,
    points: shifted.map((p) => `${p.x},${p.y}`),
    pointsStr: shifted.map((p) => `${p.x},${p.y}`).join(' ')
  };
};

export default function App() {
  const [session, setSession] = useState(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isSignUp, setIsSignUp] = useState(false);
  const [authError, setAuthError] = useState('');

  const [isMobile, setIsMobile] = useState(() => window.innerWidth <= 768);
  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const [ws, setWs] = useState(() => {
    try {
      const cached = localStorage.getItem('syncnotes_ws_cache');
      return cached ? JSON.parse(cached) : initialWorkspace();
    } catch {
      return initialWorkspace();
    }
  });

  const wsRef = useRef(ws);
  wsRef.current = ws;

  const [activeTabId, setActiveTabId] = useState('tab-board-1');
  const [historyMap, setHistoryMap] = useState({});

  const [selectedNoteIds, setSelectedNoteIds] = useState([]);
  const selectedNoteIdsRef = useRef([]);
  selectedNoteIdsRef.current = selectedNoteIds;

  const [selectedStrokeIds, setSelectedStrokeIds] = useState([]);
  const selectedStrokeIdsRef = useRef([]);
  selectedStrokeIdsRef.current = selectedStrokeIds;

  const [renamingNoteId, setRenamingNoteId] = useState(null);
  const [noteTitleDraft, setNoteTitleDraft] = useState('');
  const [selectedCellKey, setSelectedCellKey] = useState(null);

  const [showMoreSettings, setShowMoreSettings] = useState(false);
  const [boardViewMode, setBoardViewMode] = useState('standard');

  const [marqueeBox, setMarqueeBox] = useState(null);
  const marqueeState = useRef(null);

  const [noteActionPopup, setNoteActionPopup] = useState(null);
  const longPressTimer = useRef(null);
  const longPressOrigin = useRef(null);

  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [pendingSync, setPendingSync] = useState(() => localStorage.getItem('syncnotes_dirty') === 'true');
  const [offlinePolicy, setOfflinePolicy] = useState(() => localStorage.getItem('syncnotes_policy') || 'overwrite');
  const [lastSavedAt, setLastSavedAt] = useState(() => {
    try {
      return localStorage.getItem('syncnotes_last_saved') || null;
    } catch {
      return null;
    }
  });
  const [isSyncingNow, setIsSyncingNow] = useState(false);

  const [toolMode, setToolMode] = useState('select');
  const [penColor, setPenColor] = useState('#111827');
  const [penWidth, setPenWidth] = useState(3);

  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(1);
  zoomRef.current = zoom;

  const canvasRef = useRef(null);
  const pinchState = useRef(null);
  const panState = useRef(null);
  const rightPanState = useRef(null);

  const [keepKeyboard, setKeepKeyboard] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const lastFocusedInput = useRef(null);
  const noteTextareaRefs = useRef({});
  const rgbColorInputRef = useRef(null);

  const noteRefs = useRef({});
  const dragState = useRef(null);
  const strokeDragState = useRef(null);
  const resizeState = useRef(null);
  const dragRaf = useRef(null);
  const activeStrokeRef = useRef(null);
  const livePolylineRef = useRef(null);
  const preEditSnapshot = useRef(null);

  const [showAddMenu, setShowAddMenu] = useState(false);
  const [addMenuPos, setAddMenuPos] = useState({ top: 44, left: 120 });
  const addBtnRef = useRef(null);

  const [contextMenu, setContextMenu] = useState(null);
  const [renamingId, setRenamingId] = useState(null);
  const [renameText, setRenameText] = useState('');
  const [confirmDeleteTab, setConfirmDeleteTab] = useState(null);

  const tabItemRefs = useRef({});
  const [tabDragVisual, setTabDragVisual] = useState(null);
  const tabDragRef = useRef(null);

  const sessionRef = useRef(session);
  sessionRef.current = session;

  const saveTimer = useRef(null);
  const saveSeqRef = useRef(0);
  const completedSaveSeqRef = useRef(0);
  const isSavingRef = useRef(false);
  const lastLocalEditRef = useRef(0);

  const registerNoteEditorRef = React.useCallback((noteId, el) => {
    if (el) {
      noteTextareaRefs.current[noteId] = el;
    } else {
      delete noteTextareaRefs.current[noteId];
    }
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => setSession(session));
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => subscription.unsubscribe();
  }, []);

  const recordSavedTimestamp = () => {
    const iso = new Date().toISOString();
    setLastSavedAt(iso);
    try {
      localStorage.setItem('syncnotes_last_saved', iso);
    } catch {}
  };

  const pushWorkspaceToCloud = async (userId, payloadWs, seqAtStart) => {
    if (!navigator.onLine || !userId) return;
    isSavingRef.current = true;
    setIsSyncingNow(true);
    const { error } = await supabase
      .from('user_workspaces')
      .upsert({ user_id: userId, data: payloadWs, updated_at: new Date().toISOString() });
    isSavingRef.current = false;
    setIsSyncingNow(false);

    if (error) {
      localStorage.setItem('syncnotes_dirty', 'true');
      setPendingSync(true);
      return;
    }

    if (seqAtStart > completedSaveSeqRef.current) {
      completedSaveSeqRef.current = seqAtStart;
    }
    recordSavedTimestamp();

    if (saveSeqRef.current === completedSaveSeqRef.current) {
      localStorage.setItem('syncnotes_dirty', 'false');
      setPendingSync(false);
    }
  };

  const syncWithCloud = async (userId, currentWs, isDirty, policy) => {
    if (!navigator.onLine || !userId) return;
    if (isDirty && policy === 'overwrite') {
      const seq = ++saveSeqRef.current;
      await pushWorkspaceToCloud(userId, currentWs, seq);
    } else {
      const { data } = await supabase
        .from('user_workspaces')
        .select('data, updated_at')
        .eq('user_id', userId)
        .maybeSingle();

      if (saveSeqRef.current > completedSaveSeqRef.current || Date.now() - lastLocalEditRef.current < 1500) {
        return;
      }

      if (data?.data?.tabs) {
        setWs(data.data);
        localStorage.setItem('syncnotes_ws_cache', JSON.stringify(data.data));
        localStorage.setItem('syncnotes_dirty', 'false');
        setPendingSync(false);
        if (data.updated_at) {
          setLastSavedAt(data.updated_at);
          try {
            localStorage.setItem('syncnotes_last_saved', data.updated_at);
          } catch {}
        }
      } else {
        const seq = ++saveSeqRef.current;
        await pushWorkspaceToCloud(userId, currentWs, seq);
      }
    }
  };

  useEffect(() => {
    const goOnline = () => {
      setIsOnline(true);
      const curSession = sessionRef.current;
      if (curSession?.user) {
        const dirty = localStorage.getItem('syncnotes_dirty') === 'true';
        const pol = localStorage.getItem('syncnotes_policy') || 'overwrite';
        const latestLocal = JSON.parse(localStorage.getItem('syncnotes_ws_cache') || 'null') || wsRef.current;
        syncWithCloud(curSession.user.id, latestLocal, dirty, pol);
      }
    };
    const goOffline = () => setIsOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  useEffect(() => {
    if (!session?.user) return;
    syncWithCloud(session.user.id, wsRef.current, pendingSync, offlinePolicy);

    const channel = supabase
      .channel('ws-sync')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'user_workspaces', filter: `user_id=eq.${session.user.id}` },
        (payload) => {
          const dirty = localStorage.getItem('syncnotes_dirty') === 'true';
          const activeEl = document.activeElement;
          const isTypingInNote = activeEl?.dataset?.stickyEditor === 'true';
          if (
            dirty ||
            isSavingRef.current ||
            isTypingInNote ||
            saveSeqRef.current > completedSaveSeqRef.current ||
            Date.now() - lastLocalEditRef.current < 1500
          ) {
            return;
          }
          if (payload.new?.data?.tabs) {
            setWs(payload.new.data);
            localStorage.setItem('syncnotes_ws_cache', JSON.stringify(payload.new.data));
            if (payload.new.updated_at) {
              setLastSavedAt(payload.new.updated_at);
              try {
                localStorage.setItem('syncnotes_last_saved', payload.new.updated_at);
              } catch {}
            }
          }
        }
      )
      .subscribe();

    return () => supabase.removeChannel(channel);
  }, [session]);

  const scheduleCloudSave = (nextWs) => {
    lastLocalEditRef.current = Date.now();
    const seq = ++saveSeqRef.current;
    try {
      localStorage.setItem('syncnotes_ws_cache', JSON.stringify(nextWs));
      localStorage.setItem('syncnotes_dirty', 'true');
    } catch {}
    setPendingSync(true);

    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      if (!navigator.onLine) {
        setPendingSync(true);
        return;
      }
      const userId = sessionRef.current?.user?.id;
      if (userId) {
        await pushWorkspaceToCloud(userId, wsRef.current, seq);
      }
    }, 150);
  };

  const persistWs = (updaterOrNextWs) => {
    setWs((prev) => {
      const nextWs = typeof updaterOrNextWs === 'function' ? updaterOrNextWs(prev) : updaterOrNextWs;
      wsRef.current = nextWs;
      scheduleCloudSave(nextWs);
      return nextWs;
    });
  };

  const commitTabData = (tabId, updater, recordHistory = true) => {
    setWs((prevWs) => {
      const tab = prevWs.tabs.find((t) => t.id === tabId);
      if (!tab) return prevWs;

      if (recordHistory) {
        setHistoryMap((prevHist) => {
          const entry = prevHist[tabId] || { past: [], future: [] };
          return {
            ...prevHist,
            [tabId]: { past: [...entry.past.slice(-29), tab.data], future: [] }
          };
        });
      }

      const nextData = typeof updater === 'function' ? updater(tab.data) : updater;
      const nextWs = {
        ...prevWs,
        tabs: prevWs.tabs.map((t) => (t.id === tabId ? { ...t, data: nextData } : t))
      };
      wsRef.current = nextWs;
      scheduleCloudSave(nextWs);
      return nextWs;
    });
  };

  const handleUndo = () => {
    if (activeTabId === 'archive') return;
    const entry = historyMap[activeTabId];
    const tab = wsRef.current.tabs.find((t) => t.id === activeTabId);
    if (!entry?.past?.length || !tab) return;

    const previous = entry.past[entry.past.length - 1];
    setHistoryMap((prev) => ({
      ...prev,
      [activeTabId]: {
        past: entry.past.slice(0, -1),
        future: [tab.data, ...entry.future]
      }
    }));

    persistWs((prevWs) => ({
      ...prevWs,
      tabs: prevWs.tabs.map((t) => (t.id === activeTabId ? { ...t, data: previous } : t))
    }));
  };

  const handleRedo = () => {
    if (activeTabId === 'archive') return;
    const entry = historyMap[activeTabId];
    const tab = wsRef.current.tabs.find((t) => t.id === activeTabId);
    if (!entry?.future?.length || !tab) return;

    const next = entry.future[0];
    setHistoryMap((prev) => ({
      ...prev,
      [activeTabId]: {
        past: [...entry.past, tab.data],
        future: entry.future.slice(1)
      }
    }));

    persistWs((prevWs) => ({
      ...prevWs,
      tabs: prevWs.tabs.map((t) => (t.id === activeTabId ? { ...t, data: next } : t))
    }));
  };

  const adjustZoom = (delta) => {
    const el = canvasRef.current;
    const oldZoom = zoomRef.current;
    const nextZoom = clampZoom(oldZoom + delta);
    if (nextZoom === oldZoom) return;

    if (el) {
      const centerX = el.scrollLeft + el.clientWidth / 2;
      const centerY = el.scrollTop + el.clientHeight / 2;
      const ratio = nextZoom / oldZoom;
      setZoom(nextZoom);
      requestAnimationFrame(() => {
        if (canvasRef.current) {
          canvasRef.current.scrollLeft = centerX * ratio - canvasRef.current.clientWidth / 2;
          canvasRef.current.scrollTop = centerY * ratio - canvasRef.current.clientHeight / 2;
        }
      });
    } else {
      setZoom(nextZoom);
    }
  };

  const archiveSelectedItems = () => {
    const tab = wsRef.current.tabs.find((t) => t.id === activeTabId);
    if (!tab || tab.type !== 'board') return;

    const noteIdsToArchive = new Set(selectedNoteIdsRef.current);
    const strokeIdsToRemove = new Set(selectedStrokeIdsRef.current);
    if (noteIdsToArchive.size === 0 && strokeIdsToRemove.size === 0) return;

    const notes = tab.data.notes || [];
    const strokes = tab.data.strokes || [];

    const archivedNotes = notes
      .filter((n) => noteIdsToArchive.has(n.id))
      .map((n) => ({
        ...n,
        ended_at: new Date().toISOString(),
        originTabId: tab.id,
        originTabTitle: tab.title,
        edit_history: [
          ...(n.edit_history || []),
          { time: new Date().toLocaleString(), change: 'Moved to archive' }
        ]
      }));

    setHistoryMap((prev) => {
      const entry = prev[tab.id] || { past: [], future: [] };
      return {
        ...prev,
        [tab.id]: { past: [...entry.past.slice(-29), tab.data], future: [] }
      };
    });

    persistWs((prev) => ({
      ...prev,
      tabs: prev.tabs.map((t) =>
        t.id === tab.id
          ? {
              ...t,
              data: {
                ...t.data,
                notes: notes.filter((n) => !noteIdsToArchive.has(n.id)),
                strokes: strokes.filter((s) => !strokeIdsToRemove.has(s.id))
              }
            }
          : t
      ),
      archive: [...archivedNotes, ...prev.archive]
    }));

    setSelectedNoteIds([]);
    setSelectedStrokeIds([]);
    setNoteActionPopup(null);
  };

  useEffect(() => {
    const onKeyDown = (e) => {
      if (activeTabId === 'archive') return;
      const tag = document.activeElement?.tagName;
      const isStickyEditor = document.activeElement?.dataset?.stickyEditor === 'true';
      const isEditingText = tag === 'TEXTAREA' || tag === 'INPUT' || isStickyEditor;

      if (!isEditingText && e.key === 'Backspace') {
        const curTab = wsRef.current.tabs.find((t) => t.id === activeTabId);
        if (
          curTab?.type === 'board' &&
          (selectedNoteIdsRef.current.length > 0 || selectedStrokeIdsRef.current.length > 0)
        ) {
          e.preventDefault();
          archiveSelectedItems();
          return;
        }
      }

      if (isEditingText) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if (
        (e.ctrlKey || e.metaKey) &&
        (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))
      ) {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  useEffect(() => {
    const onPointerMove = (e) => {
      const dr = tabDragRef.current;
      if (!dr) return;
      const dx = e.clientX - dr.startX;
      const dy = Math.abs(e.clientY - dr.startY);
      if (!dr.active) {
        if (dy > 12) {
          tabDragRef.current = null;
          return;
        }
        if (Math.abs(dx) < 10) return;
      }
      dr.active = true;

      let dropTargetId = null;
      let dropSide = 'before';
      for (const t of wsRef.current.tabs) {
        if (t.id === dr.tabId) continue;
        const el = tabItemRefs.current[t.id];
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (e.clientX >= r.left && e.clientX <= r.right) {
          dropTargetId = t.id;
          dropSide = e.clientX < r.left + r.width / 2 ? 'before' : 'after';
          break;
        }
      }

      setTabDragVisual({
        tabId: dr.tabId,
        offsetX: dx,
        dropTargetId,
        dropSide
      });
    };

    const onPointerUp = () => {
      const dr = tabDragRef.current;
      if (!dr) return;
      const wasActive = dr.active;
      tabDragRef.current = null;

      if (wasActive && tabDragVisual?.dropTargetId) {
        const { tabId, dropTargetId, dropSide } = tabDragVisual;
        persistWs((prev) => {
          const list = [...prev.tabs];
          const fromIdx = list.findIndex((t) => t.id === tabId);
          const targetIdx = list.findIndex((t) => t.id === dropTargetId);
          if (fromIdx === -1 || targetIdx === -1) return prev;
          const [moved] = list.splice(fromIdx, 1);
          moved.groupId = list[targetIdx]?.groupId ?? null;
          let insertIdx = list.findIndex((t) => t.id === dropTargetId);
          if (dropSide === 'after') insertIdx += 1;
          list.splice(Math.max(0, insertIdx), 0, moved);
          return { ...prev, tabs: list };
        });
      }
      setTabDragVisual(null);
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [tabDragVisual]);

  const startTabPointerDrag = (e, tab) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.tagName === 'INPUT') return;
    const isGrip = e.target.closest('[data-tab-grip="true"]');
    if (!isGrip && e.pointerType !== 'mouse') return;
    tabDragRef.current = {
      tabId: tab.id,
      startX: e.clientX,
      startY: e.clientY,
      active: false
    };
  };

  const keepFocusIfEnabled = (e) => {
    if (!keepKeyboard) return;
    const nextTarget = e.relatedTarget;
    if (nextTarget && (nextTarget.tagName === 'INPUT' || nextTarget.tagName === 'TEXTAREA' || nextTarget.tagName === 'SELECT')) {
      return;
    }
    setTimeout(() => {
      if (lastFocusedInput.current && document.body.contains(lastFocusedInput.current)) {
        lastFocusedInput.current.focus();
      }
    }, 10);
  };

  const openAddMenu = (e) => {
    e.stopPropagation();
    if (!showAddMenu && addBtnRef.current) {
      const rect = addBtnRef.current.getBoundingClientRect();
      setAddMenuPos({
        top: Math.min(window.innerHeight - 100, rect.bottom + 6),
        left: Math.min(window.innerWidth - 185, Math.max(8, rect.left))
      });
    }
    setShowAddMenu((prev) => !prev);
  };

  const addTab = (type) => {
    const id = 'tab-' + uid();
    const count = ws.tabs.filter((t) => t.type === type).length + 1;
    const newTab = {
      id,
      title: type === 'board' ? `Board ${count}` : `Table ${count}`,
      type,
      groupId: null,
      data: type === 'board' ? defaultBoardData() : defaultTableData()
    };
    persistWs((prev) => ({ ...prev, tabs: [...prev.tabs, newTab] }));
    setActiveTabId(id);
    setShowAddMenu(false);
  };

  const createGroupForTab = (tabId) => {
    const colors = ['#3b82f6', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6'];
    const groupId = 'grp-' + uid();
    persistWs((prev) => {
      const newGroup = {
        id: groupId,
        name: 'Group',
        color: colors[prev.groups.length % colors.length],
        collapsed: false
      };
      const nextTabs = prev.tabs.map((t) => (t.id === tabId ? { ...t, groupId } : t));
      return { ...prev, groups: [...prev.groups, newGroup], tabs: nextTabs };
    });
    setContextMenu(null);
  };

  const confirmRemoveTab = (tab) => {
    const archivedItems =
      tab.type === 'board'
        ? (tab.data.notes || []).map((n) => ({
            ...n,
            ended_at: new Date().toISOString(),
            originTabId: tab.id,
            originTabTitle: tab.title,
            edit_history: [
              ...(n.edit_history || []),
              { time: new Date().toLocaleString(), change: `Tab "${tab.title}" deleted` }
            ]
          }))
        : [];

    persistWs((prev) => {
      const nextTabs = prev.tabs.filter((t) => t.id !== tab.id);
      const usedGroups = new Set(nextTabs.map((t) => t.groupId).filter(Boolean));
      const nextGroups = prev.groups.filter((g) => usedGroups.has(g.id));
      if (activeTabId === tab.id) {
        setActiveTabId(nextTabs[0]?.id || 'archive');
      }
      return {
        ...prev,
        tabs: nextTabs,
        groups: nextGroups,
        archive: [...archivedItems, ...prev.archive]
      };
    });
    setConfirmDeleteTab(null);
  };

  const activeTab = ws.tabs.find((t) => t.id === activeTabId);

  const addNote = () => {
    if (!activeTab || activeTab.type !== 'board') return;
    const newNote = {
      id: 'note-' + uid(),
      title: 'Note',
      created_at: new Date().toISOString(),
      content: '',
      htmlContent: '',
      bg_color: '#fef08a',
      text_color: '#1f2937',
      font_size: 16,
      pos_x: 24,
      pos_y: 24,
      width: 220,
      height: 220,
      edit_history: [{ time: new Date().toLocaleString(), change: 'Created note' }]
    };
    commitTabData(activeTab.id, (d) => ({ ...d, notes: [...(d.notes || []), newNote] }));
    setSelectedNoteIds([newNote.id]);
    setSelectedStrokeIds([]);
  };

  const updateSelectedNotes = (updates, logText, recordHistory = true) => {
    if (!activeTab || activeTab.type !== 'board' || selectedNoteIds.length === 0) return;
    const targetSet = new Set(selectedNoteIds);
    commitTabData(
      activeTab.id,
      (d) => ({
        ...d,
        notes: (d.notes || []).map((n) => {
          if (!targetSet.has(n.id)) return n;
          const hist = logText
            ? [...(n.edit_history || []), { time: new Date().toLocaleString(), change: logText }]
            : n.edit_history;
          return { ...n, ...updates, edit_history: hist };
        })
      }),
      recordHistory
    );
  };

  const updateNote = (noteId, updates, logText, recordHistory = true) => {
    if (!activeTab || activeTab.type !== 'board') return;
    commitTabData(
      activeTab.id,
      (d) => ({
        ...d,
        notes: (d.notes || []).map((n) => {
          if (n.id !== noteId) return n;
          const hist = logText
            ? [...(n.edit_history || []), { time: new Date().toLocaleString(), change: logText }]
            : n.edit_history;
          return { ...n, ...updates, edit_history: hist };
        })
      }),
      recordHistory
    );
  };

  const applyRichCommand = (noteId, cmd) => {
    const editor = noteTextareaRefs.current[noteId];
    if (!editor) return;
    editor.focus();
    document.execCommand(cmd, false, null);
    const html = editor.innerHTML;
    const plain = editor.innerText || '';
    persistWs((prev) => ({
      ...prev,
      tabs: prev.tabs.map((t) =>
        t.id === activeTab?.id
          ? {
              ...t,
              data: {
                ...t.data,
                notes: t.data.notes.map((n) => (n.id === noteId ? { ...n, htmlContent: html, content: plain } : n))
              }
            }
          : t
      )
    }));
  };

  const handleStickyEditorKeyDown = (e) => {
    const editor = e.currentTarget;

    if (e.ctrlKey || e.metaKey) {
      const k = e.key.toLowerCase();
      if (k === 'b') {
        e.preventDefault();
        document.execCommand('bold', false, null);
        return;
      }
      if (k === 'i') {
        e.preventDefault();
        document.execCommand('italic', false, null);
        return;
      }
      if (k === 'u') {
        e.preventDefault();
        document.execCommand('underline', false, null);
        return;
      }
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      if (e.shiftKey) {
        document.execCommand('outdent', false, null);
      } else {
        document.execCommand('indent', false, null);
      }
      return;
    }

    if (e.key === 'Enter') {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        let node = sel.anchorNode;
        while (node && node !== editor) {
          if (node.nodeName === 'LI') {
            const liText = (node.textContent || '').replace(/\u200B/g, '').trim();
            if (!liText) {
              e.preventDefault();
              document.execCommand('outdent', false, null);
            }
            return;
          }
          node = node.parentNode;
        }
      }
    }
  };

  const handleStickyEditorInput = (e, note) => {
    const editor = e.currentTarget;
    const html = editor.innerHTML;
    const plain = editor.innerText || '';
    const curTabId = activeTab?.id;
    if (!curTabId) return;

    persistWs((prev) => ({
      ...prev,
      tabs: prev.tabs.map((t) =>
        t.id === curTabId
          ? {
              ...t,
              data: {
                ...t.data,
                notes: t.data.notes.map((n) => (n.id === note.id ? { ...n, htmlContent: html, content: plain } : n))
              }
            }
          : t
      )
    }));
  };

  const moveSelectedNotesLayer = (direction) => {
    if (!activeTab || activeTab.type !== 'board' || selectedNoteIds.length === 0) return;
    const notes = [...(activeTab.data.notes || [])];
    const targetSet = new Set(selectedNoteIds);
    const moving = notes.filter((n) => targetSet.has(n.id));
    const remaining = notes.filter((n) => !targetSet.has(n.id));

    let nextNotes = notes;
    if (direction === 'top') {
      nextNotes = [...remaining, ...moving];
    } else if (direction === 'bottom') {
      nextNotes = [...moving, ...remaining];
    } else if (direction === 'forward') {
      const firstId = moving[0]?.id;
      const idx = firstId ? notes.findIndex((n) => n.id === firstId) : -1;
      if (idx !== -1) {
        const copy = [...notes];
        const [single] = copy.splice(idx, 1);
        copy.splice(Math.min(copy.length, idx + 1), 0, single);
        nextNotes = copy;
      }
    } else if (direction === 'backward') {
      const firstId = moving[0]?.id;
      const idx = firstId ? notes.findIndex((n) => n.id === firstId) : -1;
      if (idx !== -1) {
        const copy = [...notes];
        const [single] = copy.splice(idx, 1);
        copy.splice(Math.max(0, idx - 1), 0, single);
        nextNotes = copy;
      }
    }

    commitTabData(activeTab.id, (d) => ({ ...d, notes: nextNotes }));
    setNoteActionPopup(null);
    setShowMoreSettings(false);
  };

  const restoreArchivedNote = (note) => {
    const targetTab =
      ws.tabs.find((t) => t.id === note.originTabId && t.type === 'board') ||
      ws.tabs.find((t) => t.type === 'board');

    if (!targetTab) {
      alert('Create a whiteboard tab first so this note has a board to return to.');
      return;
    }

    const restored = {
      ...note,
      ended_at: null,
      edit_history: [
        ...(note.edit_history || []),
        { time: new Date().toLocaleString(), change: `Restored to "${targetTab.title}"` }
      ]
    };

    persistWs((prev) => ({
      ...prev,
      tabs: prev.tabs.map((t) =>
        t.id === targetTab.id ? { ...t, data: { ...t.data, notes: [restored, ...(t.data.notes || [])] } } : t
      ),
      archive: prev.archive.filter((a) => a.id !== note.id)
    }));
  };

  const clearLongPress = () => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
    longPressOrigin.current = null;
  };

  const handleNoteTouchStart = (e, note) => {
    if (e.touches.length >= 2) {
      clearLongPress();
      dragState.current = null;
      resizeState.current = null;
      return;
    }
    if (e.target.closest('[data-sticky-editor="true"]')) {
      clearLongPress();
      return;
    }
    if (toolMode === 'draw' || e.touches.length !== 1) {
      clearLongPress();
      return;
    }
    const t = e.touches[0];
    longPressOrigin.current = { x: t.clientX, y: t.clientY, noteId: note.id };
    clearTimeout(longPressTimer.current);

    longPressTimer.current = setTimeout(() => {
      dragState.current = null;
      setSelectedNoteIds([note.id]);
      setSelectedStrokeIds([]);
      if (navigator.vibrate) {
        try { navigator.vibrate(30); } catch {}
      }
      const popupW = 190;
      const popupH = 210;
      const safeX = Math.min(window.innerWidth - popupW - 12, Math.max(12, t.clientX - popupW / 2));
      const safeY = Math.min(window.innerHeight - popupH - 12, Math.max(60, t.clientY - 20));
      setNoteActionPopup({ noteId: note.id, x: safeX, y: safeY });
      longPressTimer.current = null;
    }, 2000);
  };

  const handleNoteTouchMove = (e) => {
    if (e.touches.length >= 2) {
      clearLongPress();
      dragState.current = null;
      resizeState.current = null;
      return;
    }
    if (e.target.closest('[data-sticky-editor="true"]')) {
      clearLongPress();
      return;
    }
    if (!longPressOrigin.current || e.touches.length !== 1) {
      clearLongPress();
      return;
    }
    const t = e.touches[0];
    const dist = Math.hypot(t.clientX - longPressOrigin.current.x, t.clientY - longPressOrigin.current.y);
    if (dist > 10) {
      clearLongPress();
    }
  };

  const handleNoteTouchEnd = () => {
    clearLongPress();
  };

  const addTableRow = () => {
    if (!activeTab || activeTab.type !== 'table') return;
    commitTabData(activeTab.id, (d) => ({
      ...d,
      rowHeaders: [...d.rowHeaders, `Row ${d.rowHeaders.length + 1}`]
    }));
  };

  const removeTableRow = () => {
    if (!activeTab || activeTab.type !== 'table' || activeTab.data.rowHeaders.length <= 1) return;
    commitTabData(activeTab.id, (d) => {
      const lastRowIdx = d.rowHeaders.length - 1;
      const nextCells = { ...d.cells };
      const nextCellColors = { ...(d.cellColors || {}) };
      Object.keys(nextCells).forEach((k) => {
        if (k.startsWith(`${lastRowIdx}-`)) delete nextCells[k];
      });
      Object.keys(nextCellColors).forEach((k) => {
        if (k.startsWith(`${lastRowIdx}-`)) delete nextCellColors[k];
      });
      return {
        ...d,
        rowHeaders: d.rowHeaders.slice(0, -1),
        cells: nextCells,
        cellColors: nextCellColors
      };
    });
  };

  const addTableCol = () => {
    if (!activeTab || activeTab.type !== 'table') return;
    commitTabData(activeTab.id, (d) => ({
      ...d,
      colHeaders: [...d.colHeaders, `Column ${d.colHeaders.length + 1}`]
    }));
  };

  const removeTableCol = () => {
    if (!activeTab || activeTab.type !== 'table' || activeTab.data.colHeaders.length <= 1) return;
    commitTabData(activeTab.id, (d) => {
      const lastColIdx = d.colHeaders.length - 1;
      const nextCells = { ...d.cells };
      const nextCellColors = { ...(d.cellColors || {}) };
      Object.keys(nextCells).forEach((k) => {
        if (k.endsWith(`-${lastColIdx}`)) delete nextCells[k];
      });
      Object.keys(nextCellColors).forEach((k) => {
        if (k.endsWith(`-${lastColIdx}`)) delete nextCellColors[k];
      });
      return {
        ...d,
        colHeaders: d.colHeaders.slice(0, -1),
        cells: nextCells,
        cellColors: nextCellColors
      };
    });
  };

  const setCellBackgroundColor = (color) => {
    if (!activeTab || activeTab.type !== 'table' || !selectedCellKey) return;
    commitTabData(activeTab.id, (d) => {
      const nextColors = { ...(d.cellColors || {}) };
      if (!color) {
        delete nextColors[selectedCellKey];
      } else {
        nextColors[selectedCellKey] = color;
      }
      return { ...d, cellColors: nextColors };
    });
  };

  const handleNoteResizeDown = (e, note, edge) => {
    if (toolMode === 'draw') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.pointerType === 'touch') return;
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    setSelectedNoteIds([note.id]);
    setSelectedStrokeIds([]);
    resizeState.current = {
      id: note.id,
      tabId: activeTab.id,
      pointerId: e.pointerId,
      edge,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origW: note.width,
      origH: note.height,
      curW: note.width,
      curH: note.height
    };
  };

  const handleNotePointerDown = (e, note) => {
    if (toolMode === 'draw') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.tagName === 'INPUT') return;

    e.stopPropagation();
    setNoteActionPopup(null);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}

    const currentNotes = activeTab?.data?.notes || [];
    let movingIds = selectedNoteIdsRef.current;
    if (!movingIds.includes(note.id)) {
      movingIds = [note.id];
      setSelectedNoteIds(movingIds);
      setSelectedStrokeIds([]);
    }

    const startPositions = {};
    for (const n of currentNotes) {
      if (movingIds.includes(n.id)) {
        startPositions[n.id] = { x: n.pos_x, y: n.pos_y };
      }
    }

    dragState.current = {
      leadId: note.id,
      movingIds,
      startPositions,
      tabId: activeTab.id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      dx: 0,
      dy: 0
    };
  };

  const handleNotePointerMove = (e) => {
    if (pinchState.current) {
      dragState.current = null;
      resizeState.current = null;
      return;
    }

    const rs = resizeState.current;
    if (rs && rs.pointerId === e.pointerId) {
      e.stopPropagation();
      const z = zoomRef.current;
      const dx = (e.clientX - rs.startClientX) / z;
      const dy = (e.clientY - rs.startClientY) / z;
      const nextW = rs.edge.includes('right') ? Math.max(140, Math.round(rs.origW + dx)) : rs.origW;
      const nextH = rs.edge.includes('bottom') ? Math.max(140, Math.round(rs.origH + dy)) : rs.origH;
      rs.curW = nextW;
      rs.curH = nextH;

      const el = noteRefs.current[rs.id];
      if (el) {
        el.style.width = `${nextW}px`;
        el.style.height = `${nextH}px`;
      }
      return;
    }

    const d = dragState.current;
    if (!d || d.pointerId !== e.pointerId) return;
    e.stopPropagation();

    const z = zoomRef.current;
    d.dx = Math.round((e.clientX - d.startClientX) / z);
    d.dy = Math.round((e.clientY - d.startClientY) / z);

    if (!dragRaf.current) {
      dragRaf.current = requestAnimationFrame(() => {
        dragRaf.current = null;
        if (!dragState.current) return;
        const curDrag = dragState.current;
        for (const id of curDrag.movingIds) {
          const orig = curDrag.startPositions[id];
          const el = noteRefs.current[id];
          if (orig && el) {
            const nx = Math.max(0, orig.x + curDrag.dx);
            const ny = Math.max(0, orig.y + curDrag.dy);
            el.style.transform = `translate3d(${nx}px, ${ny}px, 0)`;
          }
        }
      });
    }
  };

  const handleNotePointerUp = (e) => {
    const rs = resizeState.current;
    if (rs && rs.pointerId === e.pointerId) {
      e.stopPropagation();
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {}
      resizeState.current = null;
      if (!pinchState.current && (rs.curW !== rs.origW || rs.curH !== rs.origH)) {
        commitTabData(rs.tabId, (data) => ({
          ...data,
          notes: (data.notes || []).map((n) =>
            n.id === rs.id ? { ...n, width: rs.curW, height: rs.curH } : n
          )
        }));
      }
      return;
    }

    const d = dragState.current;
    if (!d || d.pointerId !== e.pointerId) return;
    e.stopPropagation();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}

    if (dragRaf.current) {
      cancelAnimationFrame(dragRaf.current);
      dragRaf.current = null;
    }

    dragState.current = null;
    if (!pinchState.current && (d.dx !== 0 || d.dy !== 0)) {
      commitTabData(d.tabId, (data) => ({
        ...data,
        notes: (data.notes || []).map((n) => {
          const orig = d.startPositions[n.id];
          if (!orig) return n;
          return {
            ...n,
            pos_x: Math.max(0, orig.x + d.dx),
            pos_y: Math.max(0, orig.y + d.dy)
          };
        })
      }));
    }
  };

  const handleStrokePointerDown = (e, stroke) => {
    if (toolMode !== 'select' || !activeTab || activeTab.type !== 'board') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}

    setSelectedStrokeIds([stroke.id]);
    setSelectedNoteIds([]);

    const z = zoomRef.current;
    const rect = canvasRef.current?.getBoundingClientRect();
    const startWorldX = rect ? (e.clientX - rect.left + (canvasRef.current?.scrollLeft || 0)) / z : 0;
    const startWorldY = rect ? (e.clientY - rect.top + (canvasRef.current?.scrollTop || 0)) / z : 0;

    strokeDragState.current = {
      strokeId: stroke.id,
      tabId: activeTab.id,
      pointerId: e.pointerId,
      startWorldX,
      startWorldY,
      lastDx: 0,
      lastDy: 0
    };
  };

  const handleCanvasPointerDown = (e) => {
    if (!activeTab || activeTab.type !== 'board') return;

    if (e.pointerType === 'mouse' && e.button === 2) {
      e.preventDefault();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {}
      rightPanState.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startScrollLeft: canvasRef.current ? canvasRef.current.scrollLeft : 0,
        startScrollTop: canvasRef.current ? canvasRef.current.scrollTop : 0
      };
      return;
    }

    if (toolMode === 'draw') {
      if (pinchState.current) return;
      if (e.pointerType === 'touch' && !e.isPrimary) return;

      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {}

      const rect = e.currentTarget.getBoundingClientRect();
      const z = zoomRef.current;
      const x = Math.round((e.clientX - rect.left + e.currentTarget.scrollLeft) / z);
      const y = Math.round((e.clientY - rect.top + e.currentTarget.scrollTop) / z);

      activeStrokeRef.current = {
        tabId: activeTab.id,
        pointerId: e.pointerId,
        id: 'str-' + uid(),
        color: penColor,
        width: penWidth,
        points: [`${x},${y}`]
      };

      if (livePolylineRef.current) {
        livePolylineRef.current.setAttribute('stroke', penColor);
        livePolylineRef.current.setAttribute('stroke-width', penWidth);
        livePolylineRef.current.setAttribute('points', `${x},${y}`);
      }
      return;
    }

    if (toolMode === 'select' && e.pointerType === 'mouse' && e.button === 0) {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {}
      const rect = e.currentTarget.getBoundingClientRect();
      const z = zoomRef.current;
      const startX = (e.clientX - rect.left + e.currentTarget.scrollLeft) / z;
      const startY = (e.clientY - rect.top + e.currentTarget.scrollTop) / z;

      setSelectedNoteIds([]);
      setSelectedStrokeIds([]);
      setNoteActionPopup(null);

      marqueeState.current = {
        pointerId: e.pointerId,
        startX,
        startY,
        curX: startX,
        curY: startY,
        active: false
      };
      setMarqueeBox(null);
    }
  };

  const handleCanvasPointerMove = (e) => {
    const sd = strokeDragState.current;
    if (sd && sd.pointerId === e.pointerId) {
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return;
      const z = zoomRef.current;
      const curWorldX = (e.clientX - rect.left + (canvasRef.current?.scrollLeft || 0)) / z;
      const curWorldY = (e.clientY - rect.top + (canvasRef.current?.scrollTop || 0)) / z;
      const stepDx = Math.round(curWorldX - sd.startWorldX - sd.lastDx);
      const stepDy = Math.round(curWorldY - sd.startWorldY - sd.lastDy);
      if (stepDx !== 0 || stepDy !== 0) {
        sd.lastDx += stepDx;
        sd.lastDy += stepDy;
        setWs((prev) => {
          const next = {
            ...prev,
            tabs: prev.tabs.map((t) =>
              t.id === sd.tabId
                ? {
                    ...t,
                    data: {
                      ...t.data,
                      strokes: (t.data.strokes || []).map((st) =>
                        st.id === sd.strokeId ? translateStroke(st, stepDx, stepDy) : st
                      )
                    }
                  }
                : t
            )
          };
          wsRef.current = next;
          return next;
        });
      }
      return;
    }

    const mq = marqueeState.current;
    if (mq && mq.pointerId === e.pointerId) {
      const rect = e.currentTarget.getBoundingClientRect();
      const z = zoomRef.current;
      mq.curX = (e.clientX - rect.left + e.currentTarget.scrollLeft) / z;
      mq.curY = (e.clientY - rect.top + e.currentTarget.scrollTop) / z;
      if (Math.hypot(mq.curX - mq.startX, mq.curY - mq.startY) > 4) {
        mq.active = true;
      }
      if (mq.active) {
        const x = Math.min(mq.startX, mq.curX);
        const y = Math.min(mq.startY, mq.curY);
        const width = Math.abs(mq.curX - mq.startX);
        const height = Math.abs(mq.curY - mq.startY);
        setMarqueeBox({ x, y, width, height });

        const notes = activeTab?.data?.notes || [];
        const strokes = activeTab?.data?.strokes || [];
        const matchedNotes = notes
          .filter((n) => {
            const nx2 = n.pos_x + n.width;
            const ny2 = n.pos_y + n.height;
            return n.pos_x < x + width && nx2 > x && n.pos_y < y + height && ny2 > y;
          })
          .map((n) => n.id);

        const matchedStrokes = strokes
          .filter((s) => {
            const b = getStrokeBounds(s);
            return b.minX < x + width && b.maxX > x && b.minY < y + height && b.maxY > y;
          })
          .map((s) => s.id);

        setSelectedNoteIds(matchedNotes);
        setSelectedStrokeIds(matchedStrokes);
      }
      return;
    }

    const rp = rightPanState.current;
    if (rp && rp.pointerId === e.pointerId) {
      const dx = e.clientX - rp.startX;
      const dy = e.clientY - rp.startY;
      if (canvasRef.current) {
        canvasRef.current.scrollLeft = rp.startScrollLeft - dx;
        canvasRef.current.scrollTop = rp.startScrollTop - dy;
      }
      return;
    }

    const s = activeStrokeRef.current;
    if (!s || s.pointerId !== e.pointerId || pinchState.current) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const z = zoomRef.current;
    const x = Math.round((e.clientX - rect.left + e.currentTarget.scrollLeft) / z);
    const y = Math.round((e.clientY - rect.top + e.currentTarget.scrollTop) / z);

    s.points.push(`${x},${y}`);
    if (livePolylineRef.current) {
      livePolylineRef.current.setAttribute('points', s.points.join(' '));
    }
  };

  const handleCanvasPointerUp = (e) => {
    const sd = strokeDragState.current;
    if (sd && sd.pointerId === e.pointerId) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {}
      strokeDragState.current = null;
      if (sd.lastDx !== 0 || sd.lastDy !== 0) {
        scheduleCloudSave(wsRef.current);
      }
      return;
    }

    const mq = marqueeState.current;
    if (mq && mq.pointerId === e.pointerId) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {}
      marqueeState.current = null;
      setMarqueeBox(null);
      return;
    }

    const rp = rightPanState.current;
    if (rp && rp.pointerId === e.pointerId) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {}
      rightPanState.current = null;
      return;
    }

    const s = activeStrokeRef.current;
    if (!s || s.pointerId !== e.pointerId) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}

    activeStrokeRef.current = null;
    if (livePolylineRef.current) livePolylineRef.current.setAttribute('points', '');

    if (s.points.length > 1) {
      const savedStroke = {
        id: s.id,
        color: s.color,
        width: s.width,
        pointsStr: s.points.join(' ')
      };
      commitTabData(s.tabId, (d) => ({
        ...d,
        strokes: [...(d.strokes || []), savedStroke]
      }));
    }
  };

  const handleCanvasTouchStart = (e) => {
    if (e.touches.length >= 2) {
      clearLongPress();
      dragState.current = null;
      resizeState.current = null;
      activeStrokeRef.current = null;
      panState.current = null;
      if (livePolylineRef.current) livePolylineRef.current.setAttribute('points', '');

      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      const midX = (t0.clientX + t1.clientX) / 2;
      const midY = (t0.clientY + t1.clientY) / 2;

      pinchState.current = {
        startDist: Math.max(dist, 1),
        startZoom: zoomRef.current,
        startMidX: midX,
        startMidY: midY,
        startScrollLeft: canvasRef.current ? canvasRef.current.scrollLeft : 0,
        startScrollTop: canvasRef.current ? canvasRef.current.scrollTop : 0
      };
    } else if (e.touches.length === 1 && toolMode === 'select' && !dragState.current) {
      if (e.target.closest('[data-sticky-note="true"]')) return;

      const t = e.touches[0];
      panState.current = {
        startX: t.clientX,
        startY: t.clientY,
        startScrollLeft: canvasRef.current ? canvasRef.current.scrollLeft : 0,
        startScrollTop: canvasRef.current ? canvasRef.current.scrollTop : 0
      };
    }
  };

  const handleCanvasTouchMove = (e) => {
    if (e.touches.length >= 2) {
      dragState.current = null;
      resizeState.current = null;
      panState.current = null;
      if (!pinchState.current) {
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        pinchState.current = {
          startDist: Math.max(Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY), 1),
          startZoom: zoomRef.current,
          startMidX: (t0.clientX + t1.clientX) / 2,
          startMidY: (t0.clientY + t1.clientY) / 2,
          startScrollLeft: canvasRef.current ? canvasRef.current.scrollLeft : 0,
          startScrollTop: canvasRef.current ? canvasRef.current.scrollTop : 0
        };
      }
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      const scaleRatio = dist / pinchState.current.startDist;
      const nextZoom = clampZoom(pinchState.current.startZoom * scaleRatio);

      setZoom(nextZoom);

      if (canvasRef.current) {
        const rect = canvasRef.current.getBoundingClientRect();
        const midX = (t0.clientX + t1.clientX) / 2;
        const midY = (t0.clientY + t1.clientY) / 2;
        const focalX =
          (pinchState.current.startScrollLeft + (pinchState.current.startMidX - rect.left)) /
          pinchState.current.startZoom;
        const focalY =
          (pinchState.current.startScrollTop + (pinchState.current.startMidY - rect.top)) /
          pinchState.current.startZoom;

        canvasRef.current.scrollLeft = focalX * nextZoom - (midX - rect.left);
        canvasRef.current.scrollTop = focalY * nextZoom - (midY - rect.top);
      }
    } else if (e.touches.length === 1 && panState.current && toolMode === 'select' && !dragState.current && !pinchState.current) {
      if (e.target.closest('[data-sticky-note="true"]')) return;
      const t = e.touches[0];
      const dx = t.clientX - panState.current.startX;
      const dy = t.clientY - panState.current.startY;
      if (canvasRef.current) {
        canvasRef.current.scrollLeft = panState.current.startScrollLeft - dx;
        canvasRef.current.scrollTop = panState.current.startScrollTop - dy;
      }
    }
  };

  const handleCanvasTouchEnd = (e) => {
    if (e.touches.length < 2) {
      pinchState.current = null;
    }
    if (e.touches.length === 0) {
      panState.current = null;
      dragState.current = null;
      resizeState.current = null;
    }
  };

  const handleAuth = async (e) => {
    e.preventDefault();
    setAuthError('');
    const { error } = isSignUp
      ? await supabase.auth.signUp({ email, password })
      : await supabase.auth.signInWithPassword({ email, password });
    if (error) setAuthError(error.message);
  };

  if (!session) {
    return (
      <div style={styles.authContainer}>
        <div style={styles.authCard}>
          <h2 style={{ margin: '0 0 8px' }}>SyncNotes PWA</h2>
          <p style={{ color: '#6b7280', fontSize: 14, marginBottom: 20 }}>
            {isSignUp ? 'Create an account to sync devices' : 'Log in to access your workspace'}
          </p>
          <form onSubmit={handleAuth} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <input
              type="email"
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              style={styles.input}
            />
            <input
              type="password"
              placeholder="Password (min 6 chars)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              style={styles.input}
            />
            {authError && <div style={{ color: '#dc2626', fontSize: 13 }}>{authError}</div>}
            <button type="submit" style={styles.primaryBtn}>
              {isSignUp ? 'Sign Up' : 'Log In'}
            </button>
          </form>
          <button
            onClick={() =>
              supabase.auth.signInWithOAuth({
                provider: 'google',
                options: { redirectTo: window.location.origin }
              })
            }
            style={styles.googleBtn}
          >
            Continue with Google
          </button>
          <p style={{ fontSize: 13, marginTop: 16, textAlign: 'center' }}>
            {isSignUp ? 'Already have an account?' : "Don't have an account?"}{' '}
            <span
              onClick={() => setIsSignUp(!isSignUp)}
              style={{ color: '#2563eb', cursor: 'pointer', fontWeight: 600 }}
            >
              {isSignUp ? 'Log In' : 'Sign Up'}
            </span>
          </p>
        </div>
      </div>
    );
  }

  const canUndo = activeTabId !== 'archive' && (historyMap[activeTabId]?.past?.length || 0) > 0;
  const canRedo = activeTabId !== 'archive' && (historyMap[activeTabId]?.future?.length || 0) > 0;
  const selectedNotesList =
    activeTab?.type === 'board'
      ? (activeTab.data.notes || []).filter((n) => selectedNoteIds.includes(n.id))
      : [];
  const primarySelectedNote = selectedNotesList[0] || null;
  const hasAnySelection = selectedNoteIds.length > 0 || selectedStrokeIds.length > 0;

  const formattedLastSaved = lastSavedAt
    ? new Date(lastSavedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : 'Not yet';

  const lastSavedText = !isOnline
    ? `Offline · ${formattedLastSaved}`
    : isSyncingNow || pendingSync
    ? 'Saving...'
    : `Saved ${formattedLastSaved}`;

  return (
    <div
      style={styles.appWrapper}
      onClick={() => {
        setContextMenu(null);
        setShowAddMenu(false);
        setShowSettings(false);
        setShowMoreSettings(false);
        setNoteActionPopup(null);
      }}
    >
      <header style={styles.tabStrip}>
        <div style={styles.tabScrollArea}>
          {ws.tabs.map((tab, idx) => {
            const grp = ws.groups.find((g) => g.id === tab.groupId);
            const showGroupPill = grp && (idx === 0 || ws.tabs[idx - 1].groupId !== grp.id);
            if (grp?.collapsed && !showGroupPill) return null;

            const isDraggingThis = tabDragVisual?.tabId === tab.id;
            const isDropTarget = tabDragVisual?.dropTargetId === tab.id;

            return (
              <React.Fragment key={tab.id}>
                {showGroupPill && (
                  <div
                    onClick={() =>
                      persistWs((prev) => ({
                        ...prev,
                        groups: prev.groups.map((g) => (g.id === grp.id ? { ...g, collapsed: !g.collapsed } : g))
                      }))
                    }
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setContextMenu({ x: e.clientX, y: e.clientY, kind: 'group', item: grp });
                    }}
                    style={{ ...styles.groupPill, backgroundColor: grp.color }}
                  >
                    {renamingId === grp.id ? (
                      <input
                        autoFocus
                        value={renameText}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setRenameText(e.target.value)}
                        onBlur={() => {
                          persistWs((prev) => ({
                            ...prev,
                            groups: prev.groups.map((g) =>
                              g.id === grp.id ? { ...g, name: renameText || 'Group' } : g
                            )
                          }));
                          setRenamingId(null);
                        }}
                        onKeyDown={(e) => e.key === 'Enter' && e.target.blur()}
                        style={styles.renameInput}
                      />
                    ) : (
                      grp.name
                    )}
                  </div>
                )}

                {!grp?.collapsed && (
                  <div
                    ref={(el) => {
                      tabItemRefs.current[tab.id] = el;
                    }}
                    onPointerDown={(e) => startTabPointerDrag(e, tab)}
                    onClick={() => {
                      if (tabDragVisual?.tabId === tab.id) return;
                      setActiveTabId(tab.id);
                      setSelectedNoteIds([]);
                      setSelectedStrokeIds([]);
                      setSelectedCellKey(null);
                      setNoteActionPopup(null);
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setContextMenu({ x: e.clientX, y: e.clientY, kind: 'tab', item: tab });
                    }}
                    style={{
                      ...(activeTabId === tab.id ? styles.activeTab : styles.tab),
                      borderBottom: grp ? `3px solid ${grp.color}` : '3px solid transparent',
                      transform: isDraggingThis ? `translateX(${tabDragVisual.offsetX}px)` : 'none',
                      zIndex: isDraggingThis ? 30 : 1,
                      position: 'relative',
                      boxShadow: isDraggingThis ? '0 8px 18px rgba(0,0,0,0.35)' : 'none',
                      borderLeft:
                        isDropTarget && tabDragVisual.dropSide === 'before'
                          ? '3px solid #3b82f6'
                          : undefined,
                      borderRight:
                        isDropTarget && tabDragVisual.dropSide === 'after'
                          ? '3px solid #3b82f6'
                          : undefined
                    }}
                  >
                    <span data-tab-grip="true" style={{ display: 'inline-flex', alignItems: 'center', touchAction: 'none' }}>
                      <GripVertical size={12} style={{ opacity: 0.5 }} />
                    </span>
                    {tab.type === 'board' ? <StickyNote size={14} /> : <LayoutGrid size={14} />}
                    {renamingId === tab.id ? (
                      <input
                        autoFocus
                        value={renameText}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setRenameText(e.target.value)}
                        onBlur={() => {
                          persistWs((prev) => ({
                            ...prev,
                            tabs: prev.tabs.map((t) =>
                              t.id === tab.id ? { ...t, title: renameText || 'Untitled' } : t
                            )
                          }));
                          setRenamingId(null);
                        }}
                        onKeyDown={(e) => e.key === 'Enter' && e.target.blur()}
                        style={styles.renameInput}
                      />
                    ) : (
                      <span>{tab.title}</span>
                    )}
                  </div>
                )}
              </React.Fragment>
            );
          })}

          <button ref={addBtnRef} onClick={openAddMenu} style={styles.addTabBtn} title="New Tab">
            <Plus size={16} />
          </button>
        </div>

        <div
          style={{ display: 'flex', alignItems: 'center', gap: 6, position: 'relative' }}
          onClick={(e) => e.stopPropagation()}
        >
          {(!isOnline || pendingSync) && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: 11,
                backgroundColor: '#374151',
                color: '#d1d5db',
                padding: '4px 8px',
                borderRadius: 6,
                marginBottom: 4,
                whiteSpace: 'nowrap'
              }}
            >
              <WifiOff size={12} /> {isOnline ? 'Syncing...' : 'Offline'}
            </span>
          )}
          <button
            onClick={() => setActiveTabId('archive')}
            style={activeTabId === 'archive' ? styles.activeTab : styles.tab}
            title="Archive"
          >
            <Archive size={14} /> ({ws.archive.length})
          </button>
          <button onClick={() => setShowSettings(!showSettings)} style={styles.iconTopBtn} title="Settings">
            <Settings size={15} />
          </button>
          <button onClick={() => supabase.auth.signOut()} style={styles.logoutBtn} title="Log out">
            <LogOut size={15} />
          </button>

          {showSettings && (
            <div style={styles.settingsPopover}>
              <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>Mobile & Offline Settings</div>
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 13,
                  cursor: 'pointer',
                  marginBottom: 12
                }}
              >
                <input
                  type="checkbox"
                  checked={keepKeyboard}
                  onChange={(e) => setKeepKeyboard(e.target.checked)}
                />
                Keep on-screen keyboard open
              </label>
              <div
                style={{
                  fontWeight: 600,
                  fontSize: 12,
                  marginBottom: 4,
                  borderTop: '1px solid #e5e7eb',
                  paddingTop: 10
                }}
              >
                When reconnecting after offline edits:
              </div>
              <select
                value={offlinePolicy}
                onChange={(e) => {
                  setOfflinePolicy(e.target.value);
                  localStorage.setItem('syncnotes_policy', e.target.value);
                }}
                style={{
                  width: '100%',
                  padding: 6,
                  borderRadius: 6,
                  border: '1px solid #d1d5db',
                  fontSize: 12
                }}
              >
                <option value="overwrite">Overwrite cloud with offline edits</option>
                <option value="keep_cloud">Discard offline edits & keep cloud</option>
              </select>
            </div>
          )}
        </div>
      </header>

      {showAddMenu && (
        <div
          style={{ ...styles.dropdownMenu, top: addMenuPos.top, left: addMenuPos.left }}
          onClick={(e) => e.stopPropagation()}
        >
          <div onClick={() => addTab('board')} style={styles.menuItem}>
            <StickyNote size={14} /> New Whiteboard
          </div>
          <div onClick={() => addTab('table')} style={styles.menuItem}>
            <LayoutGrid size={14} /> New Table
          </div>
        </div>
      )}

      {contextMenu && (
        <div
          style={{ ...styles.contextMenu, top: contextMenu.y, left: contextMenu.x }}
          onClick={(e) => e.stopPropagation()}
        >
          {contextMenu.kind === 'tab' ? (
            <>
              <div
                onClick={() => {
                  setRenamingId(contextMenu.item.id);
                  setRenameText(contextMenu.item.title);
                  setContextMenu(null);
                }}
                style={styles.menuItem}
              >
                Rename Tab
              </div>
              {!contextMenu.item.groupId && (
                <div onClick={() => createGroupForTab(contextMenu.item.id)} style={styles.menuItem}>
                  <FolderPlus size={14} /> Add to New Group
                </div>
              )}
              {ws.groups.map((g) => (
                <div
                  key={g.id}
                  onClick={() => {
                    persistWs((prev) => ({
                      ...prev,
                      tabs: prev.tabs.map((t) => (t.id === contextMenu.item.id ? { ...t, groupId: g.id } : t))
                    }));
                    setContextMenu(null);
                  }}
                  style={styles.menuItem}
                >
                  Move to "{g.name}"
                </div>
              ))}
              {contextMenu.item.groupId && (
                <div
                  onClick={() => {
                    persistWs((prev) => ({
                      ...prev,
                      tabs: prev.tabs.map((t) => (t.id === contextMenu.item.id ? { ...t, groupId: null } : t))
                    }));
                    setContextMenu(null);
                  }}
                  style={styles.menuItem}
                >
                  Remove from Group
                </div>
              )}
              <div
                onClick={() => {
                  setConfirmDeleteTab(contextMenu.item);
                  setContextMenu(null);
                }}
                style={{ ...styles.menuItem, color: '#dc2626', borderTop: '1px solid #e5e7eb' }}
              >
                <Trash2 size={14} /> Delete {contextMenu.item.type === 'board' ? 'Whiteboard' : 'Table'}
              </div>
            </>
          ) : (
            <>
              <div
                onClick={() => {
                  setRenamingId(contextMenu.item.id);
                  setRenameText(contextMenu.item.name);
                  setContextMenu(null);
                }}
                style={styles.menuItem}
              >
                Rename Group
              </div>
              <div
                onClick={() => {
                  persistWs((prev) => ({
                    ...prev,
                    groups: prev.groups.filter((g) => g.id !== contextMenu.item.id),
                    tabs: prev.tabs.map((t) => (t.groupId === contextMenu.item.id ? { ...t, groupId: null } : t))
                  }));
                  setContextMenu(null);
                }}
                style={styles.menuItem}
              >
                Ungroup Tabs
              </div>
            </>
          )}
        </div>
      )}

      {noteActionPopup && (
        <div
          style={{ ...styles.contextMenu, top: noteActionPopup.y, left: noteActionPopup.x, zIndex: 180 }}
          onClick={(e) => e.stopPropagation()}
        >
          <div
            style={{
              padding: '7px 12px',
              fontSize: 11,
              fontWeight: 700,
              color: '#6b7280',
              backgroundColor: '#f9fafb',
              borderBottom: '1px solid #e5e7eb',
              display: 'flex',
              alignItems: 'center',
              gap: 6
            }}
          >
            <Layers size={12} /> Sticky Note Options
          </div>
          <div onClick={() => moveSelectedNotesLayer('top')} style={styles.menuItem}>
            Move to Top
          </div>
          <div onClick={() => moveSelectedNotesLayer('forward')} style={styles.menuItem}>
            Move Forward
          </div>
          <div onClick={() => moveSelectedNotesLayer('backward')} style={styles.menuItem}>
            Move Backward
          </div>
          <div onClick={() => moveSelectedNotesLayer('bottom')} style={styles.menuItem}>
            Move to Bottom
          </div>
          <div
            onClick={archiveSelectedItems}
            style={{ ...styles.menuItem, color: '#dc2626', borderTop: '1px solid #e5e7eb' }}
          >
            <Trash2 size={14} /> Archive Note
          </div>
        </div>
      )}

      {showMoreSettings && primarySelectedNote && (
        <div
          style={styles.moreSettingsPopover}
          onClick={(e) => e.stopPropagation()}
        >
          <div style={{ fontWeight: 700, fontSize: 12, color: '#374151', marginBottom: 8 }}>
            Formatting
          </div>
          <div style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
            <button
              type="button"
              onClick={() => applyRichCommand(primarySelectedNote.id, 'bold')}
              style={styles.toolBtn}
              title="Bold (Ctrl+B)"
            >
              <Bold size={14} /> B
            </button>
            <button
              type="button"
              onClick={() => applyRichCommand(primarySelectedNote.id, 'italic')}
              style={styles.toolBtn}
              title="Italic (Ctrl+I)"
            >
              <Italic size={14} /> I
            </button>
            <button
              type="button"
              onClick={() => applyRichCommand(primarySelectedNote.id, 'underline')}
              style={styles.toolBtn}
              title="Underline (Ctrl+U)"
            >
              <Underline size={14} /> U
            </button>
          </div>

          {!isMobile && (
            <>
              <div style={{ fontWeight: 700, fontSize: 12, color: '#374151', marginBottom: 6, borderTop: '1px solid #e5e7eb', paddingTop: 10 }}>
                Layer Order
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5, marginBottom: 12 }}>
                <button type="button" onClick={() => moveSelectedNotesLayer('top')} style={styles.toolBtn}>
                  Top
                </button>
                <button type="button" onClick={() => moveSelectedNotesLayer('bottom')} style={styles.toolBtn}>
                  Bottom
                </button>
                <button type="button" onClick={() => moveSelectedNotesLayer('forward')} style={styles.toolBtn}>
                  Forward
                </button>
                <button type="button" onClick={() => moveSelectedNotesLayer('backward')} style={styles.toolBtn}>
                  Backward
                </button>
              </div>
            </>
          )}

          <div style={{ fontWeight: 700, fontSize: 12, color: '#374151', marginBottom: 6, borderTop: '1px solid #e5e7eb', paddingTop: 10 }}>
            View Mode
          </div>
          <div style={{ display: 'flex', gap: 5 }}>
            {['standard', 'compact', 'spacious'].map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setBoardViewMode(mode)}
                style={boardViewMode === mode ? styles.activeToolBtn : styles.toolBtn}
              >
                {mode.charAt(0).toUpperCase() + mode.slice(1)}
              </button>
            ))}
          </div>
        </div>
      )}

      {confirmDeleteTab && (
        <div style={styles.modalBackdrop}>
          <div style={styles.modalCard}>
            <h3 style={{ margin: '0 0 8px' }}>Delete "{confirmDeleteTab.title}"?</h3>
            <p style={{ fontSize: 14, color: '#4b5563', marginBottom: 18 }}>
              Are you sure you want to delete this entire{' '}
              {confirmDeleteTab.type === 'board' ? 'whiteboard' : 'table'}? This cannot be undone.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button onClick={() => setConfirmDeleteTab(null)} style={styles.cancelBtn}>
                Cancel
              </button>
              <button onClick={() => confirmRemoveTab(confirmDeleteTab)} style={styles.confirmDeleteBtn}>
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {activeTab?.type === 'board' && (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          <div style={styles.fixedBoardToolbar}>
            <div style={styles.fixedToolbarLeft}>
              <button
                onClick={() => setToolMode('select')}
                style={toolMode === 'select' ? styles.activeIconOnlyBtn : styles.iconOnlyBtn}
                title="Select"
              >
                <MousePointer size={21} />
              </button>

              <button
                onClick={() => setToolMode('draw')}
                style={toolMode === 'draw' ? styles.activeIconOnlyBtn : styles.iconOnlyBtn}
                title="Draw"
              >
                <PenTool size={21} />
              </button>

              <button onClick={addNote} style={styles.primaryIconOnlyBtn} title="New Note">
                <StickyNote size={21} />
              </button>

              <button
                onClick={archiveSelectedItems}
                disabled={!hasAnySelection}
                style={hasAnySelection ? styles.archiveIconOnlyBtn : styles.disabledIconOnlyBtn}
                title="Archive Selected"
              >
                <Archive size={21} />
              </button>

              {toolMode === 'draw' && (
                <>
                  <label style={styles.controlLabel}>
                    Pen: <input type="color" value={penColor} onChange={(e) => setPenColor(e.target.value)} />
                  </label>
                  <label style={styles.controlLabel}>
                    Width:{' '}
                    <input
                      type="range"
                      min="1"
                      max="20"
                      value={penWidth}
                      onChange={(e) => setPenWidth(Number(e.target.value))}
                      style={{ width: 60 }}
                    />
                    <span>{penWidth}px</span>
                  </label>
                  {activeTab.data.strokes?.length > 0 && (
                    <button
                      onClick={() => commitTabData(activeTab.id, (d) => ({ ...d, strokes: [] }))}
                      style={styles.archiveBtn}
                    >
                      Clear Ink
                    </button>
                  )}
                </>
              )}

              {primarySelectedNote && (
                <>
                  <label style={styles.controlLabel}>
                    Color:{' '}
                    {PRESET_NOTE_COLORS.map((c) => (
                      <span
                        key={c.value}
                        title={c.label}
                        onClick={() =>
                          updateSelectedNotes({ bg_color: c.value }, `Changed note color to ${c.label}`)
                        }
                        style={{
                          ...styles.colorDot,
                          backgroundColor: c.value,
                          border: primarySelectedNote.bg_color === c.value ? '2px solid #000' : '1px solid #9ca3af'
                        }}
                      />
                    ))}
                    <button
                      type="button"
                      onClick={() => rgbColorInputRef.current?.click()}
                      title="Custom RGB Color"
                      style={styles.rgbPlusBtn}
                    >
                      <Plus size={12} />
                    </button>
                    <input
                      ref={rgbColorInputRef}
                      type="color"
                      value={primarySelectedNote.bg_color}
                      onChange={(e) =>
                        updateSelectedNotes(
                          { bg_color: e.target.value },
                          `Changed note color to ${e.target.value}`
                        )
                      }
                      style={{ position: 'absolute', opacity: 0, width: 0, height: 0, pointerEvents: 'none' }}
                    />
                  </label>

                  <label style={styles.controlLabel}>
                    Text:{' '}
                    <input
                      type="color"
                      value={primarySelectedNote.text_color}
                      onChange={(e) =>
                        updateSelectedNotes({ text_color: e.target.value }, 'Changed text color')
                      }
                    />
                  </label>

                  <label style={styles.controlLabel}>
                    Font:{' '}
                    <input
                      type="number"
                      min="12"
                      max="36"
                      value={primarySelectedNote.font_size}
                      onChange={(e) =>
                        updateSelectedNotes(
                          { font_size: Number(e.target.value) },
                          `Changed font size to ${e.target.value}px`
                        )
                      }
                      style={{ width: 44, padding: 2 }}
                    />
                  </label>

                  <label style={styles.controlLabel}>
                    Size:{' '}
                    <select
                      value={`${primarySelectedNote.width}x${primarySelectedNote.height}`}
                      onChange={(e) => {
                        const [w, h] = e.target.value.split('x').map(Number);
                        updateSelectedNotes({ width: w, height: h }, `Resized note to ${w}x${h}`);
                      }}
                    >
                      <option value="180x180">Small</option>
                      <option value="220x220">Medium</option>
                      <option value="300x280">Large</option>
                    </select>
                  </label>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowMoreSettings((prev) => !prev);
                    }}
                    style={showMoreSettings ? styles.activeToolBtn : styles.toolBtn}
                  >
                    See more settings <ChevronDown size={13} />
                  </button>
                </>
              )}
            </div>

            <div style={styles.fixedToolbarRight}>
              <span style={styles.lastSavedBadge} title="Last cloud save status">
                {lastSavedText}
              </span>
              <button onClick={() => adjustZoom(-0.15)} style={styles.toolBtn} title="Zoom Out">
                <Minus size={14} />
              </button>
              <span style={{ fontSize: 12, fontWeight: 600, minWidth: 38, textAlign: 'center' }}>
                {Math.round(zoom * 100)}%
              </span>
              <button onClick={() => adjustZoom(0.15)} style={styles.toolBtn} title="Zoom In">
                <Plus size={14} />
              </button>
              <button onClick={handleUndo} disabled={!canUndo} style={canUndo ? styles.toolBtn : styles.disabledBtn} title="Undo">
                <Undo2 size={15} />
              </button>
              <button onClick={handleRedo} disabled={!canRedo} style={canRedo ? styles.toolBtn : styles.disabledBtn} title="Redo">
                <Redo2 size={15} />
              </button>
            </div>
          </div>

          <div
            ref={canvasRef}
            style={{
              ...styles.canvas,
              cursor: toolMode === 'draw' ? 'crosshair' : 'default',
              backgroundSize: boardViewMode === 'compact' ? '14px 14px' : boardViewMode === 'spacious' ? '32px 32px' : '20px 20px'
            }}
            onContextMenu={(e) => e.preventDefault()}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handleCanvasPointerMove}
            onPointerUp={handleCanvasPointerUp}
            onTouchStart={handleCanvasTouchStart}
            onTouchMove={handleCanvasTouchMove}
            onTouchEnd={handleCanvasTouchEnd}
          >
            <div style={{ width: 3000 * zoom, height: 3000 * zoom, position: 'relative' }}>
              <div
                style={{
                  transform: `scale(${zoom})`,
                  transformOrigin: '0 0',
                  width: 3000,
                  height: 3000,
                  position: 'relative'
                }}
              >
                <svg
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: 3000,
                    height: 3000,
                    pointerEvents: toolMode === 'select' ? 'auto' : 'none'
                  }}
                >
                  {(activeTab.data.strokes || []).map((s) => {
                    const isSelected = selectedStrokeIds.includes(s.id);
                    const ptsAttr = s.pointsStr || (s.points || []).map((p) => `${p.x},${p.y}`).join(' ');
                    return (
                      <g key={s.id} style={{ cursor: toolMode === 'select' ? 'move' : 'default' }}>
                        <polyline
                          fill="none"
                          stroke="transparent"
                          strokeWidth={Math.max(14, (s.width || 3) + 10)}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          points={ptsAttr}
                          pointerEvents={toolMode === 'select' ? 'stroke' : 'none'}
                          onPointerDown={(e) => handleStrokePointerDown(e, s)}
                        />
                        {isSelected && (
                          <polyline
                            fill="none"
                            stroke="#2563eb"
                            strokeWidth={(s.width || 3) + 6}
                            strokeDasharray="6 4"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            points={ptsAttr}
                            pointerEvents="none"
                            opacity={0.55}
                          />
                        )}
                        <polyline
                          fill="none"
                          stroke={s.color}
                          strokeWidth={s.width}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          points={ptsAttr}
                          pointerEvents="none"
                        />
                      </g>
                    );
                  })}
                  <polyline
                    ref={livePolylineRef}
                    fill="none"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points=""
                    pointerEvents="none"
                  />
                </svg>

                {marqueeBox && (
                  <div
                    style={{
                      position: 'absolute',
                      left: marqueeBox.x,
                      top: marqueeBox.y,
                      width: marqueeBox.width,
                      height: marqueeBox.height,
                      border: '1.5px solid #2563eb',
                      backgroundColor: 'rgba(37, 99, 235, 0.14)',
                      pointerEvents: 'none',
                      zIndex: 999
                    }}
                  />
                )}

                {(activeTab.data.notes || []).map((note, index) => {
                  const isNoteSelected = selectedNoteIds.includes(note.id);
                  const editorPadding =
                    boardViewMode === 'compact' ? 6 : boardViewMode === 'spacious' ? 16 : 10;

                  return (
                    <div
                      key={note.id}
                      data-sticky-note="true"
                      ref={(el) => {
                        noteRefs.current[note.id] = el;
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!selectedNoteIds.includes(note.id)) {
                          setSelectedNoteIds([note.id]);
                          setSelectedStrokeIds([]);
                        }
                      }}
                      onTouchStart={(e) => handleNoteTouchStart(e, note)}
                      onTouchMove={handleNoteTouchMove}
                      onTouchEnd={handleNoteTouchEnd}
                      onTouchCancel={handleNoteTouchEnd}
                      style={{
                        ...styles.stickyNote,
                        zIndex: index + 1,
                        left: 0,
                        top: 0,
                        transform: `translate3d(${note.pos_x}px, ${note.pos_y}px, 0)`,
                        width: note.width,
                        height: note.height,
                        backgroundColor: note.bg_color,
                        outline: isNoteSelected ? '2px solid #2563eb' : 'none',
                        pointerEvents: toolMode === 'draw' ? 'none' : 'auto'
                      }}
                    >
                      <div
                        onPointerDown={(e) => handleNotePointerDown(e, note)}
                        onPointerMove={handleNotePointerMove}
                        onPointerUp={handleNotePointerUp}
                        style={styles.dragHandle}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flex: 1, minWidth: 0 }}>
                          <span data-tab-grip="true" style={{ touchAction: 'none' }}>⠿</span>
                          {renamingNoteId === note.id ? (
                            <input
                              autoFocus
                              value={noteTitleDraft}
                              onClick={(e) => e.stopPropagation()}
                              onPointerDown={(e) => e.stopPropagation()}
                              onChange={(e) => setNoteTitleDraft(e.target.value)}
                              onBlur={() => {
                                const nextTitle = noteTitleDraft.trim() || 'Note';
                                if (nextTitle !== (note.title || 'Note')) {
                                  updateNote(note.id, { title: nextTitle }, `Renamed note to "${nextTitle}"`);
                                }
                                setRenamingNoteId(null);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') e.target.blur();
                                if (e.key === 'Escape') setRenamingNoteId(null);
                              }}
                              style={styles.noteTitleInput}
                            />
                          ) : (
                            <span
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedNoteIds([note.id]);
                                setRenamingNoteId(note.id);
                                setNoteTitleDraft(note.title || 'Note');
                              }}
                              title="Click to rename note"
                              style={styles.noteTitleText}
                            >
                              {note.title || 'Note'}
                            </span>
                          )}
                        </div>
                        <span style={{ fontSize: 10, opacity: 0.7, marginLeft: 6, flexShrink: 0 }}>
                          {new Date(note.created_at).toLocaleDateString()}
                        </span>
                      </div>

                      <StickyNoteEditor
                        note={note}
                        editorPadding={editorPadding}
                        onRegisterRef={registerNoteEditorRef}
                        onFocusNote={(e, n) => {
                          setSelectedNoteIds([n.id]);
                          setSelectedStrokeIds([]);
                          lastFocusedInput.current = e.currentTarget;
                          preEditSnapshot.current = activeTab.data;
                        }}
                        onInputNote={handleStickyEditorInput}
                        onKeyDownNote={handleStickyEditorKeyDown}
                        onBlurNote={(e, n) => {
                          if (preEditSnapshot.current) {
                            const snapshot = preEditSnapshot.current;
                            preEditSnapshot.current = null;
                            setHistoryMap((prev) => {
                              const entry = prev[activeTab.id] || { past: [], future: [] };
                              return {
                                ...prev,
                                [activeTab.id]: { past: [...entry.past.slice(-29), snapshot], future: [] }
                              };
                            });
                          }
                          const plain = e.currentTarget.innerText || '';
                          const html = e.currentTarget.innerHTML;
                          updateNote(
                            n.id,
                            { content: plain, htmlContent: html },
                            `Edited: "${plain.slice(0, 25)}..."`,
                            false
                          );
                          keepFocusIfEnabled(e);
                        }}
                      />

                      <div
                        onPointerDown={(e) => handleNoteResizeDown(e, note, 'right')}
                        onPointerMove={handleNotePointerMove}
                        onPointerUp={handleNotePointerUp}
                        title="Drag right edge to resize width"
                        style={styles.resizeRightEdge}
                      />

                      <div
                        onPointerDown={(e) => handleNoteResizeDown(e, note, 'bottom')}
                        onPointerMove={handleNotePointerMove}
                        onPointerUp={handleNotePointerUp}
                        title="Drag bottom edge to resize height"
                        style={styles.resizeBottomEdge}
                      />

                      <div
                        onPointerDown={(e) => handleNoteResizeDown(e, note, 'bottom-right')}
                        onPointerMove={handleNotePointerMove}
                        onPointerUp={handleNotePointerUp}
                        title="Drag corner to resize"
                        style={styles.resizeCornerHandle}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {activeTab?.type === 'table' && (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          <div style={styles.toolbar}>
            <div style={styles.controlsGroup}>
              <h3 style={{ margin: 0, fontSize: 15, whiteSpace: 'nowrap', flexShrink: 0 }}>
                {activeTab.title} ({activeTab.data.rowHeaders.length}×{activeTab.data.colHeaders.length})
              </h3>

              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                <button onClick={addTableRow} style={styles.toolBtn} title="Add Row">
                  <Plus size={13} /> Row
                </button>
                <button
                  onClick={removeTableRow}
                  disabled={activeTab.data.rowHeaders.length <= 1}
                  style={activeTab.data.rowHeaders.length <= 1 ? styles.disabledBtn : styles.toolBtn}
                  title="Remove Last Row"
                >
                  <Minus size={13} /> Row
                </button>
                <button onClick={addTableCol} style={styles.toolBtn} title="Add Column">
                  <Plus size={13} /> Col
                </button>
                <button
                  onClick={removeTableCol}
                  disabled={activeTab.data.colHeaders.length <= 1}
                  style={activeTab.data.colHeaders.length <= 1 ? styles.disabledBtn : styles.toolBtn}
                  title="Remove Last Column"
                >
                  <Minus size={13} /> Col
                </button>
              </div>

              <label style={styles.controlLabel}>
                Text:{' '}
                <input
                  type="color"
                  value={activeTab.data.textColor || '#111827'}
                  onChange={(e) => commitTabData(activeTab.id, (d) => ({ ...d, textColor: e.target.value }))}
                />
              </label>

              <label style={styles.controlLabel}>
                Font:{' '}
                <input
                  type="number"
                  min="11"
                  max="28"
                  value={activeTab.data.fontSize || 14}
                  onChange={(e) => commitTabData(activeTab.id, (d) => ({ ...d, fontSize: Number(e.target.value) }))}
                  style={{ width: 48, padding: 3 }}
                />
              </label>

              <label style={styles.controlLabel}>
                Cell Fill:{' '}
                {['', '#fef08a', '#bbf7d0', '#bfdbfe', '#fbcfe8', '#fed7aa', '#e5e7eb'].map((c) => {
                  const activeColor = selectedCellKey ? activeTab.data.cellColors?.[selectedCellKey] || '' : '';
                  return (
                    <span
                      key={c || 'none'}
                      onClick={() => setCellBackgroundColor(c)}
                      title={selectedCellKey ? (c ? `Fill cell ${c}` : 'Clear cell fill') : 'Select a cell first'}
                      style={{
                        ...styles.colorDot,
                        backgroundColor: c || '#ffffff',
                        opacity: selectedCellKey ? 1 : 0.45,
                        border: activeColor === c && selectedCellKey ? '2px solid #000' : '1px solid #9ca3af',
                        position: 'relative'
                      }}
                    >
                      {!c && (
                        <span
                          style={{
                            position: 'absolute',
                            inset: 0,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: 10,
                            color: '#dc2626',
                            fontWeight: 700
                          }}
                        >
                          ×
                        </span>
                      )}
                    </span>
                  );
                })}
                {selectedCellKey && (
                  <input
                    type="color"
                    value={activeTab.data.cellColors?.[selectedCellKey] || '#ffffff'}
                    onChange={(e) => setCellBackgroundColor(e.target.value)}
                    title="Custom cell fill color"
                  />
                )}
              </label>
            </div>

            <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
              <span style={styles.lastSavedBadge} title="Last cloud save status">
                {lastSavedText}
              </span>
              <button onClick={handleUndo} disabled={!canUndo} style={canUndo ? styles.toolBtn : styles.disabledBtn}>
                <Undo2 size={15} />
              </button>
              <button onClick={handleRedo} disabled={!canRedo} style={canRedo ? styles.toolBtn : styles.disabledBtn}>
                <Redo2 size={15} />
              </button>
            </div>
          </div>

          <div style={{ padding: 20, overflow: 'auto', flex: 1 }}>
            <table style={{ ...styles.table, minWidth: Math.max(600, (activeTab.data.colHeaders.length + 1) * 160) }}>
              <thead>
                <tr>
                  <th style={styles.cornerCell}>Row / Col</th>
                  {activeTab.data.colHeaders.map((col, cIdx) => {
                    const hdrKey = `col-${cIdx}`;
                    const bg = activeTab.data.cellColors?.[hdrKey] || '#f9fafb';
                    return (
                      <th
                        key={cIdx}
                        onClick={() => setSelectedCellKey(hdrKey)}
                        style={{
                          ...styles.headerCell,
                          backgroundColor: bg,
                          outline: selectedCellKey === hdrKey ? '2px solid #2563eb' : 'none'
                        }}
                      >
                        <textarea
                          rows={2}
                          value={col}
                          onFocus={(e) => {
                            setSelectedCellKey(hdrKey);
                            lastFocusedInput.current = e.target;
                            preEditSnapshot.current = activeTab.data;
                          }}
                          onChange={(e) => {
                            const val = e.target.value;
                            commitTabData(
                              activeTab.id,
                              (d) => {
                                const updated = [...d.colHeaders];
                                updated[cIdx] = val;
                                return { ...d, colHeaders: updated };
                              },
                              false
                            );
                          }}
                          onBlur={(e) => {
                            if (preEditSnapshot.current) {
                              const snapshot = preEditSnapshot.current;
                              preEditSnapshot.current = null;
                              setHistoryMap((prev) => ({
                                ...prev,
                                [activeTab.id]: {
                                  past: [...(prev[activeTab.id]?.past || []).slice(-29), snapshot],
                                  future: []
                                }
                              }));
                            }
                            keepFocusIfEnabled(e);
                          }}
                          style={{
                            ...styles.headerInput,
                            color: activeTab.data.textColor,
                            fontSize: activeTab.data.fontSize
                          }}
                        />
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {activeTab.data.rowHeaders.map((row, rIdx) => {
                  const rowHdrKey = `row-${rIdx}`;
                  const rowBg = activeTab.data.cellColors?.[rowHdrKey] || '#f9fafb';
                  return (
                    <tr key={rIdx}>
                      <td
                        onClick={() => setSelectedCellKey(rowHdrKey)}
                        style={{
                          ...styles.headerCell,
                          backgroundColor: rowBg,
                          outline: selectedCellKey === rowHdrKey ? '2px solid #2563eb' : 'none'
                        }}
                      >
                        <textarea
                          rows={2}
                          value={row}
                          onFocus={(e) => {
                            setSelectedCellKey(rowHdrKey);
                            lastFocusedInput.current = e.target;
                            preEditSnapshot.current = activeTab.data;
                          }}
                          onChange={(e) => {
                            const val = e.target.value;
                            commitTabData(
                              activeTab.id,
                              (d) => {
                                const updated = [...d.rowHeaders];
                                updated[rIdx] = val;
                                return { ...d, rowHeaders: updated };
                              },
                              false
                            );
                          }}
                          onBlur={(e) => {
                            if (preEditSnapshot.current) {
                              const snapshot = preEditSnapshot.current;
                              preEditSnapshot.current = null;
                              setHistoryMap((prev) => ({
                                ...prev,
                                [activeTab.id]: {
                                  past: [...(prev[activeTab.id]?.past || []).slice(-29), snapshot],
                                  future: []
                                }
                              }));
                            }
                            keepFocusIfEnabled(e);
                          }}
                          style={{
                            ...styles.headerInput,
                            color: activeTab.data.textColor,
                            fontSize: activeTab.data.fontSize
                          }}
                        />
                      </td>
                      {activeTab.data.colHeaders.map((_, cIdx) => {
                        const key = `${rIdx}-${cIdx}`;
                        const cellBg = activeTab.data.cellColors?.[key] || '#ffffff';
                        return (
                          <td
                            key={key}
                            onClick={() => setSelectedCellKey(key)}
                            style={{
                              ...styles.dataCell,
                              backgroundColor: cellBg,
                              outline: selectedCellKey === key ? '2px solid #2563eb' : 'none'
                            }}
                          >
                            <textarea
                              rows={3}
                              value={activeTab.data.cells[key] || ''}
                              placeholder="..."
                              onFocus={(e) => {
                                setSelectedCellKey(key);
                                lastFocusedInput.current = e.target;
                                preEditSnapshot.current = activeTab.data;
                              }}
                              onChange={(e) => {
                                const val = e.target.value;
                                commitTabData(
                                  activeTab.id,
                                  (d) => ({
                                    ...d,
                                    cells: { ...d.cells, [key]: val }
                                  }),
                                  false
                                );
                              }}
                              onBlur={(e) => {
                                if (preEditSnapshot.current) {
                                  const snapshot = preEditSnapshot.current;
                                  preEditSnapshot.current = null;
                                  setHistoryMap((prev) => ({
                                    ...prev,
                                    [activeTab.id]: {
                                      past: [...(prev[activeTab.id]?.past || []).slice(-29), snapshot],
                                      future: []
                                    }
                                  }));
                                }
                                keepFocusIfEnabled(e);
                              }}
                              style={{
                                ...styles.cellInput,
                                backgroundColor: 'transparent',
                                color: activeTab.data.textColor,
                                fontSize: activeTab.data.fontSize
                              }}
                            />
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTabId === 'archive' && (
        <div style={{ padding: 20, overflowY: 'auto', flex: 1 }}>
          <h3 style={{ marginTop: 0 }}>Archived Notes & Edit History</h3>
          {ws.archive.length === 0 && <p style={{ color: '#6b7280' }}>No archived notes yet.</p>}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 16 }}>
            {ws.archive.map((note) => (
              <div key={note.id} style={{ ...styles.archiveCard, borderLeft: `6px solid ${note.bg_color}` }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#6b7280', marginBottom: 4 }}>
                  {note.title || 'Note'}
                </div>
                <p style={{ fontWeight: 600, margin: '0 0 8px', whiteSpace: 'pre-wrap' }}>
                  {note.content || '(Empty note)'}
                </p>
                <div style={{ fontSize: 12, color: '#4b5563', marginBottom: 8 }}>
                  <div>
                    <strong>Board:</strong> {note.originTabTitle || 'Main Board'}
                  </div>
                  <div>
                    <strong>Created:</strong> {new Date(note.created_at).toLocaleString()}
                  </div>
                  <div>
                    <strong>Ended:</strong>{' '}
                    {note.ended_at ? new Date(note.ended_at).toLocaleString() : 'N/A'}
                  </div>
                </div>
                <div style={styles.historyBox}>
                  <div
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      marginBottom: 4,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 4
                    }}
                  >
                    <Clock size={12} /> Modification Log:
                  </div>
                  {(note.edit_history || []).map((entry, idx) => (
                    <div key={idx} style={{ fontSize: 11, color: '#374151', marginBottom: 2 }}>
                      [{entry.time}] {entry.change}
                    </div>
                  ))}
                </div>
                <button onClick={() => restoreArchivedNote(note)} style={styles.restoreBtn}>
                  <RotateCcw size={13} /> Restore to Board
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const styles = {
  appWrapper: {
    height: '100vh',
    display: 'flex',
    flexDirection: 'column',
    fontFamily: 'system-ui, sans-serif',
    backgroundColor: '#f3f4f6',
    overscrollBehavior: 'none',
    overflow: 'hidden'
  },
  authContainer: {
    height: '100vh',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#f3f4f6',
    fontFamily: 'system-ui, sans-serif'
  },
  authCard: {
    backgroundColor: '#fff',
    padding: 32,
    borderRadius: 12,
    boxShadow: '0 4px 12px rgba(0,0,0,0.08)',
    width: '100%',
    maxWidth: 360
  },
  input: {
    padding: '10px 12px',
    borderRadius: 6,
    border: '1px solid #d1d5db',
    fontSize: 14
  },
  primaryBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#2563eb',
    color: '#fff',
    border: 'none',
    padding: '7px 12px',
    borderRadius: 6,
    cursor: 'pointer',
    fontWeight: 600,
    fontSize: 13,
    flexShrink: 0
  },
  iconOnlyBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 36,
    height: 36,
    backgroundColor: '#f3f4f6',
    color: '#111827',
    border: '1px solid #d1d5db',
    borderRadius: 6,
    cursor: 'pointer',
    flexShrink: 0
  },
  activeIconOnlyBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 36,
    height: 36,
    backgroundColor: '#111827',
    color: '#fff',
    border: '1px solid #111827',
    borderRadius: 6,
    cursor: 'pointer',
    flexShrink: 0
  },
  primaryIconOnlyBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 36,
    height: 36,
    backgroundColor: '#2563eb',
    color: '#fff',
    border: 'none',
    borderRadius: 6,
    cursor: 'pointer',
    flexShrink: 0
  },
  archiveIconOnlyBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 36,
    height: 36,
    backgroundColor: '#fee2e2',
    color: '#b91c1c',
    border: '1px solid #fecaca',
    borderRadius: 6,
    cursor: 'pointer',
    flexShrink: 0
  },
  disabledIconOnlyBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 36,
    height: 36,
    backgroundColor: '#f9fafb',
    color: '#d1d5db',
    border: '1px solid #e5e7eb',
    borderRadius: 6,
    cursor: 'not-allowed',
    flexShrink: 0
  },
  rgbPlusBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 18,
    height: 18,
    borderRadius: '50%',
    border: '1px solid #6b7280',
    backgroundColor: '#ffffff',
    color: '#111827',
    cursor: 'pointer',
    padding: 0,
    flexShrink: 0
  },
  googleBtn: {
    width: '100%',
    marginTop: 10,
    padding: '8px 14px',
    borderRadius: 6,
    border: '1px solid #d1d5db',
    backgroundColor: '#fff',
    cursor: 'pointer',
    fontWeight: 600,
    fontSize: 14
  },
  tabStrip: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '6px 12px 0',
    backgroundColor: '#111827',
    color: '#fff',
    gap: 8,
    flexShrink: 0,
    position: 'relative',
    zIndex: 40
  },
  tabScrollArea: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    overflowX: 'auto',
    touchAction: 'pan-x',
    WebkitOverflowScrolling: 'touch',
    flex: 1
  },
  tab: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    background: '#1f2937',
    color: '#9ca3af',
    border: 'none',
    padding: '7px 12px',
    borderRadius: '8px 8px 0 0',
    cursor: 'pointer',
    fontSize: 13,
    whiteSpace: 'nowrap',
    userSelect: 'none',
    touchAction: 'pan-x'
  },
  activeTab: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    background: '#f3f4f6',
    color: '#111827',
    border: 'none',
    padding: '7px 12px',
    borderRadius: '8px 8px 0 0',
    cursor: 'pointer',
    fontSize: 13,
    fontWeight: 600,
    whiteSpace: 'nowrap',
    userSelect: 'none',
    touchAction: 'pan-x'
  },
  groupPill: {
    padding: '4px 10px',
    borderRadius: 12,
    fontSize: 11,
    fontWeight: 700,
    color: '#fff',
    cursor: 'pointer',
    marginRight: 2,
    whiteSpace: 'nowrap'
  },
  renameInput: {
    width: 90,
    fontSize: 12,
    padding: '1px 4px',
    borderRadius: 4,
    border: '1px solid #2563eb',
    outline: 'none'
  },
  addTabBtn: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: '#374151',
    color: '#fff',
    border: 'none',
    padding: 6,
    borderRadius: 6,
    cursor: 'pointer',
    flexShrink: 0
  },
  dropdownMenu: {
    position: 'fixed',
    backgroundColor: '#fff',
    color: '#111827',
    borderRadius: 8,
    boxShadow: '0 10px 25px rgba(0,0,0,0.28)',
    zIndex: 999,
    minWidth: 175,
    overflow: 'hidden',
    border: '1px solid #d1d5db'
  },
  settingsPopover: {
    position: 'absolute',
    top: 38,
    right: 0,
    backgroundColor: '#fff',
    color: '#111827',
    padding: 14,
    borderRadius: 10,
    boxShadow: '0 10px 25px rgba(0,0,0,0.2)',
    zIndex: 120,
    width: 240,
    border: '1px solid #e5e7eb'
  },
  moreSettingsPopover: {
    position: 'fixed',
    top: 90,
    left: 260,
    backgroundColor: '#fff',
    color: '#111827',
    padding: 12,
    borderRadius: 10,
    boxShadow: '0 10px 25px rgba(0,0,0,0.22)',
    zIndex: 250,
    width: 230,
    border: '1px solid #d1d5db'
  },
  contextMenu: {
    position: 'fixed',
    backgroundColor: '#fff',
    color: '#111827',
    borderRadius: 8,
    boxShadow: '0 8px 20px rgba(0,0,0,0.2)',
    zIndex: 100,
    minWidth: 185,
    overflow: 'hidden',
    border: '1px solid #e5e7eb'
  },
  menuItem: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '10px 14px',
    fontSize: 13,
    cursor: 'pointer',
    backgroundColor: '#fff'
  },
  modalBackdrop: {
    position: 'fixed',
    inset: 0,
    backgroundColor: 'rgba(0,0,0,0.45)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 200
  },
  modalCard: {
    backgroundColor: '#fff',
    padding: 24,
    borderRadius: 12,
    maxWidth: 380,
    width: '90%',
    boxShadow: '0 10px 25px rgba(0,0,0,0.2)'
  },
  cancelBtn: {
    padding: '8px 14px',
    borderRadius: 6,
    border: '1px solid #d1d5db',
    backgroundColor: '#fff',
    cursor: 'pointer',
    fontWeight: 600
  },
  confirmDeleteBtn: {
    padding: '8px 14px',
    borderRadius: 6,
    border: 'none',
    backgroundColor: '#dc2626',
    color: '#fff',
    cursor: 'pointer',
    fontWeight: 600
  },
  iconTopBtn: {
    background: 'transparent',
    color: '#d1d5db',
    border: '1px solid #374151',
    padding: '6px 8px',
    borderRadius: 6,
    cursor: 'pointer',
    marginBottom: 4
  },
  logoutBtn: {
    background: 'transparent',
    color: '#f87171',
    border: '1px solid #374151',
    padding: '6px 8px',
    borderRadius: 6,
    cursor: 'pointer',
    marginBottom: 4
  },
  fixedBoardToolbar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 48,
    minHeight: 48,
    maxHeight: 48,
    padding: '0 10px',
    backgroundColor: '#fff',
    borderBottom: '1px solid #e5e7eb',
    gap: 8,
    flexShrink: 0,
    overflow: 'hidden'
  },
  fixedToolbarLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    minWidth: 0,
    overflowX: 'auto',
    whiteSpace: 'nowrap',
    scrollbarWidth: 'none'
  },
  fixedToolbarRight: {
    display: 'flex',
    alignItems: 'center',
    gap: 5,
    flexShrink: 0
  },
  lastSavedBadge: {
    fontSize: 11,
    fontWeight: 600,
    color: '#4b5563',
    backgroundColor: '#f3f4f6',
    border: '1px solid #e5e7eb',
    padding: '4px 8px',
    borderRadius: 6,
    whiteSpace: 'nowrap',
    minWidth: 118,
    textAlign: 'center',
    flexShrink: 0
  },
  toolbar: {
    display: 'flex',
    flexWrap: 'nowrap',
    alignItems: 'center',
    height: 48,
    minHeight: 48,
    maxHeight: 48,
    overflowX: 'auto',
    scrollbarWidth: 'none',
    gap: 10,
    padding: '0 14px',
    backgroundColor: '#fff',
    borderBottom: '1px solid #e5e7eb',
    flexShrink: 0
  },
  controlsGroup: {
    display: 'flex',
    flexWrap: 'nowrap',
    alignItems: 'center',
    gap: 10,
    flexShrink: 0
  },
  toolBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#f3f4f6',
    color: '#111827',
    border: '1px solid #d1d5db',
    padding: '6px 10px',
    borderRadius: 6,
    cursor: 'pointer',
    fontSize: 13,
    fontWeight: 500,
    whiteSpace: 'nowrap',
    flexShrink: 0
  },
  activeToolBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#111827',
    color: '#fff',
    border: '1px solid #111827',
    padding: '6px 10px',
    borderRadius: 6,
    cursor: 'pointer',
    fontSize: 13,
    fontWeight: 600,
    whiteSpace: 'nowrap',
    flexShrink: 0
  },
  disabledBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#f9fafb',
    color: '#d1d5db',
    border: '1px solid #e5e7eb',
    padding: '6px 10px',
    borderRadius: 6,
    cursor: 'not-allowed',
    fontSize: 13,
    whiteSpace: 'nowrap',
    flexShrink: 0
  },
  controlLabel: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    fontSize: 13,
    fontWeight: 500,
    whiteSpace: 'nowrap',
    flexShrink: 0
  },
  colorDot: {
    width: 18,
    height: 18,
    borderRadius: '50%',
    cursor: 'pointer',
    display: 'inline-block',
    flexShrink: 0
  },
  archiveBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#fee2e2',
    color: '#b91c1c',
    border: 'none',
    padding: '6px 10px',
    borderRadius: 6,
    cursor: 'pointer',
    fontSize: 13,
    fontWeight: 600,
    whiteSpace: 'nowrap',
    flexShrink: 0
  },
  canvas: {
    position: 'relative',
    flex: 1,
    overflow: 'auto',
    overscrollBehavior: 'none',
    touchAction: 'none',
    backgroundImage: 'radial-gradient(#d1d5db 1px, transparent 1px)',
    backgroundSize: '20px 20px'
  },
  stickyNote: {
    position: 'absolute',
    display: 'flex',
    flexDirection: 'column',
    borderRadius: 8,
    boxShadow: '0 6px 14px rgba(0,0,0,0.12)',
    overflow: 'hidden',
    willChange: 'transform'
  },
  dragHandle: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '8px 10px',
    backgroundColor: 'rgba(0,0,0,0.08)',
    cursor: 'grab',
    fontSize: 12,
    fontWeight: 700,
    userSelect: 'none',
    touchAction: 'none'
  },
  noteTitleText: {
    cursor: 'text',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    padding: '1px 4px',
    borderRadius: 4
  },
  noteTitleInput: {
    width: '100%',
    minWidth: 60,
    fontSize: 12,
    fontWeight: 700,
    padding: '1px 4px',
    borderRadius: 4,
    border: '1px solid #2563eb',
    backgroundColor: '#fff',
    color: '#111827',
    outline: 'none'
  },
  noteRichEditor: {
    flex: 1,
    width: '100%',
    border: 'none',
    background: 'transparent',
    padding: 10,
    overflowY: 'auto',
    WebkitOverflowScrolling: 'touch',
    outline: 'none',
    fontFamily: 'inherit',
    textAlign: 'left',
    boxSizing: 'border-box',
    touchAction: 'pan-y',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word'
  },
  resizeRightEdge: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 7,
    height: '100%',
    cursor: 'ew-resize',
    touchAction: 'none'
  },
  resizeBottomEdge: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    width: '100%',
    height: 7,
    cursor: 'ns-resize',
    touchAction: 'none'
  },
  resizeCornerHandle: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 14,
    height: 14,
    cursor: 'nwse-resize',
    touchAction: 'none',
    background: 'linear-gradient(135deg, transparent 50%, rgba(0,0,0,0.22) 50%)'
  },
  table: {
    borderCollapse: 'collapse',
    width: '100%',
    tableLayout: 'fixed',
    backgroundColor: '#fff',
    boxShadow: '0 2px 6px rgba(0,0,0,0.06)'
  },
  cornerCell: {
    border: '1px solid #d1d5db',
    padding: 8,
    backgroundColor: '#e5e7eb',
    fontSize: 13,
    width: 140
  },
  headerCell: {
    border: '1px solid #d1d5db',
    padding: 4,
    backgroundColor: '#f9fafb',
    verticalAlign: 'top'
  },
  headerInput: {
    width: '100%',
    border: 'none',
    background: 'transparent',
    fontWeight: 700,
    padding: 6,
    textAlign: 'center',
    resize: 'vertical',
    whiteSpace: 'pre-wrap',
    wordWrap: 'break-word',
    fontFamily: 'inherit',
    boxSizing: 'border-box'
  },
  dataCell: {
    border: '1px solid #d1d5db',
    padding: 4,
    verticalAlign: 'top'
  },
  cellInput: {
    width: '100%',
    border: 'none',
    padding: 6,
    outline: 'none',
    resize: 'vertical',
    whiteSpace: 'pre-wrap',
    wordWrap: 'break-word',
    fontFamily: 'inherit',
    boxSizing: 'border-box'
  },
  archiveCard: {
    backgroundColor: '#fff',
    padding: 16,
    borderRadius: 8,
    boxShadow: '0 2px 6px rgba(0,0,0,0.06)'
  },
  historyBox: {
    backgroundColor: '#f9fafb',
    padding: 8,
    borderRadius: 6,
    maxHeight: 110,
    overflowY: 'auto',
    marginBottom: 10,
    border: '1px solid #e5e7eb'
  },
  restoreBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#e0e7ff',
    color: '#1d4ed8',
    border: 'none',
    padding: '6px 10px',
    borderRadius: 6,
    cursor: 'pointer',
    fontSize: 12,
    fontWeight: 600
  }
};