import React, { useState, useEffect, useMemo } from 'react';
import { Card, CardContent } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Badge } from '../../components/ui/Badge';
import { Skeleton } from '../../components/ui/Skeleton';
import { 
  Building2, Plus, Edit, Trash2, Users, Upload, RefreshCw, X, Check, AlertCircle, Hash,
  Settings2, LayoutGrid, CheckCircle2
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  collection, getDocs, doc, getDoc, setDoc, deleteDoc, updateDoc, writeBatch 
} from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useToast } from '../../contexts/ToastContext';
import ExcelImportModal from '../../components/ExcelImportModal';

export default function Chapters() {
  const [chapters, setChapters] = useState([]);
  const [members, setMembers] = useState([]);
  const [tableCapacity, setTableCapacity] = useState(6);
  const [savingCapacity, setSavingCapacity] = useState(false);
  const [loading, setLoading] = useState(true);

  // Modals
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingChapter, setEditingChapter] = useState(null);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [selectedChapterForImport, setSelectedChapterForImport] = useState(null);

  // Form State
  const [formData, setFormData] = useState({
    name: '',
    prefix: '',
    membersPerTable: 2,
    description: ''
  });
  const [formSubmitting, setFormSubmitting] = useState(false);

  const { success, error } = useToast();

  const fetchData = async () => {
    setLoading(true);
    try {
      const [chaptersSnap, membersSnap, settingsSnap] = await Promise.all([
        getDocs(collection(db, 'chapters')),
        getDocs(collection(db, 'members')),
        getDoc(doc(db, 'settings', 'meeting'))
      ]);

      const chaptersData = chaptersSnap.docs.map(d => ({
        id: d.id,
        membersPerTable: 2,
        ...d.data()
      }));

      // Sort chapters alphabetically
      chaptersData.sort((a, b) => (a.name || '').localeCompare(b.name || ''));

      const membersData = membersSnap.docs.map(d => ({
        id: d.id,
        ...d.data()
      }));

      if (settingsSnap.exists() && settingsSnap.data()?.tableCapacity) {
        setTableCapacity(settingsSnap.data().tableCapacity);
      }

      setChapters(chaptersData);
      setMembers(membersData);
    } catch (err) {
      console.error("Failed to load chapters", err);
      error("Failed to load chapters.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  // Save Table Capacity
  const handleSaveTableCapacity = async (capacityVal) => {
    const num = parseInt(capacityVal, 10);
    if (isNaN(num) || num < 2 || num > 20) {
      error("Table capacity must be between 2 and 20.");
      return;
    }

    setSavingCapacity(true);
    try {
      await setDoc(doc(db, 'settings', 'meeting'), {
        tableCapacity: num,
        updatedAt: new Date().toISOString()
      }, { merge: true });
      setTableCapacity(num);
      success(`Table capacity set to ${num} members per table.`);
    } catch (err) {
      console.error(err);
      error("Failed to update table capacity.");
    } finally {
      setSavingCapacity(false);
    }
  };

  // Compute member counts per chapter
  const chapterMemberCounts = useMemo(() => {
    const counts = {};
    members.forEach(m => {
      const chap = (m.chapter || '').trim();
      if (chap) {
        counts[chap.toLowerCase()] = (counts[chap.toLowerCase()] || 0) + 1;
      }
    });
    return counts;
  }, [members]);

  // Find unmanaged chapters found in members collection
  const unmanagedChapters = useMemo(() => {
    const existingNames = new Set(chapters.map(c => (c.name || '').trim().toLowerCase()));
    const unmanaged = new Set();
    members.forEach(m => {
      const chap = (m.chapter || '').trim();
      if (chap && chap !== 'No Chapter' && !existingNames.has(chap.toLowerCase())) {
        unmanaged.add(chap);
      }
    });
    return Array.from(unmanaged);
  }, [chapters, members]);

  // Handle Form Name Change (auto-populate prefix with first letter)
  const handleNameChange = (e) => {
    const val = e.target.value;
    const autoPrefix = val.trim().charAt(0).toUpperCase();
    
    setFormData(prev => {
      const shouldAutoUpdate = !prev.prefix || prev.prefix === prev.name.trim().charAt(0).toUpperCase();
      return {
        ...prev,
        name: val,
        prefix: shouldAutoUpdate ? autoPrefix : prev.prefix
      };
    });
  };

  const handleOpenAdd = () => {
    setEditingChapter(null);
    setFormData({ 
      name: '', 
      prefix: '', 
      membersPerTable: 2, 
      description: '' 
    });
    setIsModalOpen(true);
  };

  const handleOpenEdit = (chap) => {
    setEditingChapter(chap);
    setFormData({
      name: chap.name || '',
      prefix: chap.prefix || '',
      membersPerTable: chap.membersPerTable || 2,
      description: chap.description || ''
    });
    setIsModalOpen(true);
  };

  const handleSaveChapter = async (e) => {
    e.preventDefault();
    const nameStr = formData.name.trim();
    const prefixStr = formData.prefix.trim().toUpperCase();
    const perTableNum = parseInt(formData.membersPerTable, 10) || 2;

    if (!nameStr) {
      error("Chapter Name is required.");
      return;
    }
    if (!prefixStr) {
      error("Chapter Code / Prefix is required (e.g. S, A).");
      return;
    }

    // Check for duplicate name or prefix
    const isNameDup = chapters.some(c => 
      c.id !== editingChapter?.id && 
      c.name?.trim().toLowerCase() === nameStr.toLowerCase()
    );
    if (isNameDup) {
      error(`A chapter with name "${nameStr}" already exists.`);
      return;
    }

    const isPrefixDup = chapters.some(c => 
      c.id !== editingChapter?.id && 
      c.prefix?.trim().toUpperCase() === prefixStr
    );
    if (isPrefixDup) {
      error(`Prefix "${prefixStr}" is already used by another chapter.`);
      return;
    }

    setFormSubmitting(true);
    try {
      if (editingChapter) {
        await updateDoc(doc(db, 'chapters', editingChapter.id), {
          name: nameStr,
          prefix: prefixStr,
          membersPerTable: perTableNum,
          description: formData.description.trim(),
          updatedAt: new Date().toISOString()
        });
        success(`Chapter "${nameStr}" updated successfully (${perTableNum} members per table).`);
      } else {
        const newRef = doc(collection(db, 'chapters'));
        await setDoc(newRef, {
          name: nameStr,
          prefix: prefixStr,
          membersPerTable: perTableNum,
          description: formData.description.trim(),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        });
        success(`Chapter "${nameStr}" added with prefix "${prefixStr}" (${perTableNum} per table).`);
      }
      setIsModalOpen(false);
      fetchData();
    } catch (err) {
      console.error(err);
      error("Failed to save chapter.");
    } finally {
      setFormSubmitting(false);
    }
  };

  const handleDeleteChapter = async (chap) => {
    const memberCount = chapterMemberCounts[chap.name?.trim().toLowerCase()] || 0;
    const msg = memberCount > 0 
      ? `Chapter "${chap.name}" has ${memberCount} members. Deleting the chapter will remove it from the meeting list. Are you sure?`
      : `Are you sure you want to delete chapter "${chap.name}"?`;

    if (!window.confirm(msg)) return;

    try {
      await deleteDoc(doc(db, 'chapters', chap.id));
      success(`Chapter "${chap.name}" deleted.`);
      fetchData();
    } catch (err) {
      console.error(err);
      error("Failed to delete chapter.");
    }
  };

  // Auto-sync unmanaged chapters from members
  const handleSyncUnmanagedChapters = async () => {
    if (unmanagedChapters.length === 0) return;
    try {
      const batch = writeBatch(db);
      const usedPrefixes = new Set(chapters.map(c => c.prefix?.toUpperCase()));

      unmanagedChapters.forEach(name => {
        let prefix = name.trim().charAt(0).toUpperCase() || 'C';
        let count = 1;
        while (usedPrefixes.has(prefix)) {
          prefix = (name.trim().charAt(0).toUpperCase() || 'C') + count;
          count++;
        }
        usedPrefixes.add(prefix);

        const newDoc = doc(collection(db, 'chapters'));
        batch.set(newDoc, {
          name: name.trim(),
          prefix: prefix,
          membersPerTable: 2,
          description: 'Auto-synced from existing members',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        });
      });

      await batch.commit();
      success(`Synced ${unmanagedChapters.length} chapter(s) successfully.`);
      fetchData();
    } catch (err) {
      console.error(err);
      error("Failed to sync chapters.");
    }
  };

  const handleOpenImport = (chap) => {
    setSelectedChapterForImport(chap);
    setIsImportModalOpen(true);
  };

  // Calculate total configured chapter members per table
  const totalConfiguredPerTable = useMemo(() => {
    return chapters.reduce((acc, c) => acc + (parseInt(c.membersPerTable, 10) || 2), 0);
  }, [chapters]);

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-gray-900 flex items-center">
            <Building2 className="w-7 h-7 mr-3 text-bni-red" />
            Meeting Chapters & Table Setup
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Configure which chapters are in the meeting, total table capacity, and how many members from each chapter sit at one table.
          </p>
        </div>
        <div className="flex items-center space-x-3">
          <Button onClick={fetchData} variant="outline" size="sm" title="Refresh">
            <RefreshCw className="w-4 h-4 mr-2" />
            Refresh
          </Button>
          <Button onClick={handleOpenAdd} className="shadow-sm">
            <Plus className="w-4 h-4 mr-2" />
            Add Chapter
          </Button>
        </div>
      </div>

      {/* Meeting Table Configuration Card */}
      <Card className="border-red-100 bg-gradient-to-br from-red-50/40 via-white to-gray-50/50 shadow-sm overflow-hidden">
        <div className="p-6">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
            
            {/* Left: Total Members Per Table Selector */}
            <div className="space-y-3">
              <div className="flex items-center space-x-2">
                <div className="w-7 h-7 rounded-lg bg-bni-red text-white flex items-center justify-center">
                  <LayoutGrid className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-gray-900 text-base">
                    Total Members Per Table (एका टेबलवर एकूण किती मेंबर्स?)
                  </h3>
                  <p className="text-xs text-gray-500">
                    Select how many total participants will be seated at each table (including captain).
                  </p>
                </div>
              </div>

              {/* Capacity Pill Buttons */}
              <div className="flex items-center gap-2 flex-wrap pt-1">
                {[4, 5, 6, 7, 8, 10].map(cap => (
                  <button
                    key={cap}
                    type="button"
                    onClick={() => handleSaveTableCapacity(cap)}
                    disabled={savingCapacity}
                    className={`px-4 py-2 rounded-xl text-sm font-bold transition-all border ${
                      tableCapacity === cap
                        ? 'bg-bni-red text-white border-bni-red shadow-md scale-105'
                        : 'bg-white text-gray-700 border-gray-200 hover:border-bni-red hover:bg-red-50/30'
                    }`}
                  >
                    {cap} Members
                  </button>
                ))}
              </div>
            </div>

            {/* Right: Chapter Quota Summary per Table */}
            <div className="lg:border-l lg:border-gray-200 lg:pl-6 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-gray-700 uppercase tracking-wider flex items-center">
                  <Settings2 className="w-3.5 h-3.5 mr-1 text-gray-400" />
                  Per Table Distribution
                </span>
                <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-white border border-gray-200 text-gray-700">
                  Total Capacity: <b>{tableCapacity}</b>
                </span>
              </div>

              {chapters.length === 0 ? (
                <p className="text-xs text-gray-400 italic">No chapters added yet.</p>
              ) : (
                <div className="flex items-center gap-2 flex-wrap">
                  {chapters.map(c => (
                    <div 
                      key={c.id}
                      className="px-3 py-1.5 bg-white border border-gray-200 rounded-lg text-xs font-medium text-gray-800 flex items-center space-x-1.5 shadow-2xs"
                    >
                      <span className="w-4 h-4 rounded bg-bni-red/10 text-bni-red font-bold text-[10px] flex items-center justify-center">
                        {c.prefix}
                      </span>
                      <span>{c.name}:</span>
                      <b className="text-bni-red">{c.membersPerTable || 2} / table</b>
                    </div>
                  ))}
                  <div className="px-2.5 py-1.5 bg-gray-100 rounded-lg text-xs text-gray-500 font-medium">
                    + 1 Captain (optional)
                  </div>
                </div>
              )}

              {totalConfiguredPerTable > tableCapacity && (
                <p className="text-xs text-amber-700 flex items-center mt-1">
                  <AlertCircle className="w-3.5 h-3.5 mr-1 text-amber-600 shrink-0" />
                  Total chapter quotas ({totalConfiguredPerTable}) exceed table capacity ({tableCapacity}). Tables will balance up to capacity.
                </p>
              )}
            </div>

          </div>
        </div>
      </Card>

      {/* Unmanaged Chapters Sync Banner */}
      {unmanagedChapters.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-sm">
          <div className="flex items-center text-amber-900 text-sm">
            <AlertCircle className="w-5 h-5 text-amber-600 mr-2 shrink-0" />
            <span>
              Found <b>{unmanagedChapters.length}</b> chapter(s) from imported members ({unmanagedChapters.join(', ')}) not yet in the meeting list.
            </span>
          </div>
          <Button 
            size="sm" 
            variant="outline" 
            onClick={handleSyncUnmanagedChapters}
            className="border-amber-300 text-amber-900 hover:bg-amber-100 shrink-0"
          >
            <Check className="w-4 h-4 mr-1.5 text-amber-700" />
            Auto-Add These Chapters
          </Button>
        </div>
      )}

      {/* Chapters Grid */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[1, 2, 3].map(i => (
            <Card key={i} className="p-6 space-y-4">
              <Skeleton className="h-6 w-3/4" />
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-10 w-full" />
            </Card>
          ))}
        </div>
      ) : chapters.length === 0 ? (
        <Card className="p-12 text-center border-dashed border-2 border-gray-200">
          <div className="w-16 h-16 bg-red-50 text-bni-red rounded-full flex items-center justify-center mx-auto mb-4">
            <Building2 className="w-8 h-8" />
          </div>
          <h3 className="text-lg font-semibold text-gray-900">No Chapters Added Yet</h3>
          <p className="text-sm text-gray-500 max-w-md mx-auto mt-2">
            Add the chapters participating in this meeting and specify how many members from each chapter should sit at one table.
          </p>
          <Button onClick={handleOpenAdd} className="mt-6">
            <Plus className="w-4 h-4 mr-2" />
            Add First Chapter
          </Button>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {chapters.map(chap => {
            const count = chapterMemberCounts[chap.name?.trim().toLowerCase()] || 0;
            const perTable = chap.membersPerTable || 2;
            return (
              <motion.div
                key={chap.id}
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2 }}
              >
                <Card className="hover:shadow-md transition-shadow border-gray-200 overflow-hidden">
                  <div className="p-5 border-b border-gray-100 flex items-start justify-between bg-gradient-to-r from-gray-50 to-white">
                    <div>
                      <div className="flex items-center space-x-2">
                        <span className="w-8 h-8 rounded-lg bg-bni-red text-white font-bold flex items-center justify-center text-base shadow-sm">
                          {chap.prefix || chap.name?.charAt(0)?.toUpperCase()}
                        </span>
                        <div>
                          <h3 className="font-bold text-gray-900 text-lg leading-tight">
                            {chap.name}
                          </h3>
                          <span className="text-xs font-mono font-semibold text-bni-red">
                            Prefix: {chap.prefix}
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center space-x-1">
                      <button
                        onClick={() => handleOpenEdit(chap)}
                        className="p-1.5 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-lg transition-colors"
                        title="Edit Chapter"
                      >
                        <Edit className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => handleDeleteChapter(chap)}
                        className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                        title="Delete Chapter"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <CardContent className="p-5 space-y-4">
                    {/* Per-Table Quota Badge */}
                    <div className="bg-red-50/50 border border-red-100 rounded-xl p-3 flex items-center justify-between">
                      <div className="text-xs text-gray-700 font-medium">
                        Per Table Quota:
                      </div>
                      <span className="px-2.5 py-1 bg-white border border-red-200 text-bni-red font-bold rounded-lg text-xs shadow-2xs">
                        {perTable} Members / Table
                      </span>
                    </div>

                    {/* Code Pattern Preview */}
                    <div className="bg-gray-50 rounded-xl p-3 border border-gray-100">
                      <div className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider mb-1 flex items-center">
                        <Hash className="w-3.5 h-3.5 mr-1 text-gray-400" />
                        Member Code Pattern
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-2 py-0.5 bg-white border border-gray-200 rounded text-xs font-mono font-bold text-gray-800 shadow-2xs">
                          {chap.prefix}1
                        </span>
                        <span className="px-2 py-0.5 bg-white border border-gray-200 rounded text-xs font-mono font-bold text-gray-800 shadow-2xs">
                          {chap.prefix}2
                        </span>
                        <span className="px-2 py-0.5 bg-white border border-gray-200 rounded text-xs font-mono font-bold text-gray-800 shadow-2xs">
                          {chap.prefix}3
                        </span>
                        <span className="text-xs text-gray-400 font-mono">...</span>
                      </div>
                    </div>

                    {/* Member Stats & Action */}
                    <div className="flex items-center justify-between pt-1">
                      <div className="flex items-center text-sm text-gray-600">
                        <Users className="w-4 h-4 mr-1.5 text-gray-400" />
                        <span><b>{count}</b> member{count === 1 ? '' : 's'}</span>
                      </div>
                      <Button 
                        size="sm" 
                        variant="outline"
                        onClick={() => handleOpenImport(chap)}
                        className="text-xs"
                      >
                        <Upload className="w-3.5 h-3.5 mr-1.5 text-green-600" />
                        Import Excel / CSV
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </motion.div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Chapter Modal */}
      <AnimatePresence>
        {isModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden"
            >
              <div className="flex items-center justify-between p-6 border-b border-gray-100 bg-gray-50/50">
                <div className="flex items-center space-x-2">
                  <div className="w-8 h-8 rounded-lg bg-red-100 text-bni-red flex items-center justify-center">
                    <Building2 className="w-4 h-4" />
                  </div>
                  <h2 className="text-lg font-bold text-gray-900">
                    {editingChapter ? 'Edit Chapter' : 'Add Meeting Chapter'}
                  </h2>
                </div>
                <button 
                  onClick={() => setIsModalOpen(false)} 
                  className="text-gray-400 hover:text-gray-500 transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleSaveChapter} className="p-6 space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Chapter Name <span className="text-red-500">*</span>
                  </label>
                  <Input
                    placeholder="e.g. Sunrise, Achievers, Shaurya"
                    value={formData.name}
                    onChange={handleNameChange}
                    required
                    autoFocus
                  />
                  <p className="text-xs text-gray-500 mt-1">
                    The name of the chapter attending the meeting.
                  </p>
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Code / Prefix <span className="text-red-500">*</span>
                  </label>
                  <div className="flex items-center space-x-2">
                    <Input
                      placeholder="e.g. S, A, E"
                      value={formData.prefix}
                      onChange={(e) => setFormData({...formData, prefix: e.target.value.toUpperCase()})}
                      className="font-mono uppercase font-bold"
                      maxLength={4}
                      required
                    />
                    <div className="shrink-0 px-3 py-2 bg-gray-100 rounded-lg text-xs font-mono font-bold text-gray-700">
                      Sample: {formData.prefix || 'S'}1, {formData.prefix || 'S'}2
                    </div>
                  </div>
                  <p className="text-xs text-gray-500 mt-1">
                    Members from this chapter will be numbered like <b>{formData.prefix || 'S'}1</b>, <b>{formData.prefix || 'S'}2</b>...
                  </p>
                </div>

                {/* Members per Table for this chapter */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Members Per Table (एका टेबलवर या चॅप्टरचे किती मेंबर?) <span className="text-red-500">*</span>
                  </label>
                  <div className="flex items-center space-x-3">
                    <Input
                      type="number"
                      min={1}
                      max={tableCapacity}
                      value={formData.membersPerTable}
                      onChange={(e) => setFormData({
                        ...formData, 
                        membersPerTable: Math.max(1, parseInt(e.target.value, 10) || 1)
                      })}
                      className="w-28 text-center font-bold text-lg"
                      required
                    />
                    <span className="text-xs text-gray-500">
                      members from <b>{formData.name || 'this chapter'}</b> will sit at each table.
                    </span>
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Description / Notes (Optional)
                  </label>
                  <Input
                    placeholder="e.g. Wednesday morning chapter"
                    value={formData.description}
                    onChange={(e) => setFormData({...formData, description: e.target.value})}
                  />
                </div>

                <div className="bg-blue-50/70 border border-blue-100 rounded-xl p-3 text-xs text-blue-800">
                  <p className="font-semibold text-blue-900 mb-0.5">Shuffling Rules:</p>
                  At every table, at most <b>{formData.membersPerTable}</b> members from <b>{formData.name || 'this chapter'}</b> will be seated. Total table capacity is currently <b>{tableCapacity}</b>.
                </div>

                <div className="flex justify-end space-x-3 pt-3 border-t border-gray-100">
                  <Button 
                    type="button" 
                    variant="outline" 
                    onClick={() => setIsModalOpen(false)}
                    disabled={formSubmitting}
                  >
                    Cancel
                  </Button>
                  <Button 
                    type="submit" 
                    isLoading={formSubmitting}
                  >
                    {editingChapter ? 'Save Changes' : 'Add Chapter'}
                  </Button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Excel Import Modal */}
      {isImportModalOpen && (
        <ExcelImportModal
          isOpen={isImportModalOpen}
          onClose={() => {
            setIsImportModalOpen(false);
            setSelectedChapterForImport(null);
          }}
          preselectedChapter={selectedChapterForImport}
          onSuccess={() => {
            setIsImportModalOpen(false);
            setSelectedChapterForImport(null);
            fetchData();
          }}
        />
      )}
    </div>
  );
}
