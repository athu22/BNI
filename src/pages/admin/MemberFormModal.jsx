import React, { useState, useEffect } from 'react';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { X, Check, Building2, Sparkles } from 'lucide-react';
import { motion } from 'framer-motion';
import { collection, doc, setDoc, updateDoc, getDocs } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useToast } from '../../contexts/ToastContext';

export default function MemberFormModal({ isOpen, onClose, member, onSuccess }) {
  const [formData, setFormData] = useState({
    memberCode: '',
    memberName: '',
    chapter: '',
    isCaptain: false
  });
  const [chapters, setChapters] = useState([]);
  const [allExistingMembers, setAllExistingMembers] = useState([]);
  const [loading, setLoading] = useState(false);
  const { success, error } = useToast();

  useEffect(() => {
    if (!isOpen) return;

    async function loadData() {
      try {
        const [chapSnap, memSnap] = await Promise.all([
          getDocs(collection(db, 'chapters')),
          getDocs(collection(db, 'members'))
        ]);
        const chaps = chapSnap.docs.map(d => ({ id: d.id, ...d.data() }));
        chaps.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        setChapters(chaps);

        const mems = memSnap.docs.map(d => ({ id: d.id, ...d.data() }));
        setAllExistingMembers(mems);
      } catch (err) {
        console.error("Failed to load chapters in member modal", err);
      }
    }
    loadData();
  }, [isOpen]);

  useEffect(() => {
    if (member) {
      setFormData({
        memberCode: member.memberCode || '',
        memberName: member.memberName || '',
        chapter: member.chapter || '',
        isCaptain: member.isCaptain || false
      });
    } else {
      setFormData({
        memberCode: '',
        memberName: '',
        chapter: '',
        isCaptain: false
      });
    }
  }, [member]);

  if (!isOpen) return null;

  // Helper to suggest next code for a given chapter
  const getSuggestedCodeForChapter = (chapterName) => {
    if (!chapterName) return '';
    const chap = chapters.find(c => c.name?.toLowerCase() === chapterName.toLowerCase());
    const prefix = (chap?.prefix || chapterName.trim().charAt(0) || 'S').toUpperCase();

    let maxNum = 0;
    allExistingMembers.forEach(m => {
      const code = (m.memberCode || '').trim().toUpperCase();
      if (code.startsWith(prefix)) {
        const num = parseInt(code.substring(prefix.length), 10);
        if (!isNaN(num) && num > maxNum) {
          maxNum = num;
        }
      }
    });

    return `${prefix}${maxNum + 1}`;
  };

  const handleChapterChange = (chapterName) => {
    const suggested = getSuggestedCodeForChapter(chapterName);
    setFormData(prev => ({
      ...prev,
      chapter: chapterName,
      // If code was empty or matches a typical auto prefix, suggest next code
      memberCode: (!prev.memberCode || /^[A-Za-z]\d*$/.test(prev.memberCode)) ? suggested : prev.memberCode
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);

    try {
      let codeStr = formData.memberCode.trim().toUpperCase();
      const nameStr = formData.memberName.trim();
      const chapterStr = formData.chapter.trim();

      if (!codeStr) {
        codeStr = getSuggestedCodeForChapter(chapterStr) || ('M-' + Math.random().toString(36).substring(2, 8).toUpperCase());
      }

      // Check duplicates (excluding current member if editing)
      const isCodeDuplicate = allExistingMembers.some(m => m.memberCode === codeStr && m.id !== member?.id);
      if (isCodeDuplicate) {
        error(`Member code "${codeStr}" is already in use.`);
        setLoading(false);
        return;
      }

      const isNameDuplicate = nameStr !== '' && allExistingMembers.some(m => 
        m.memberName && m.memberName.toLowerCase() === nameStr.toLowerCase() && 
        m.chapter?.toLowerCase() === chapterStr.toLowerCase() &&
        m.id !== member?.id
      );

      if (isNameDuplicate) {
        error("A member with this name already exists in this chapter.");
        setLoading(false);
        return;
      }

      if (member) {
        // Edit
        await updateDoc(doc(db, 'members', member.id), {
          ...formData,
          memberCode: codeStr,
          memberName: nameStr,
          chapter: chapterStr,
          updatedAt: new Date().toISOString()
        });
        success("Member updated successfully.");
      } else {
        // Add
        const newRef = doc(collection(db, 'members'));
        await setDoc(newRef, {
          ...formData,
          memberCode: codeStr,
          memberName: nameStr,
          chapter: chapterStr,
          status: 'Active',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        });
        success("Member added successfully.");
      }

      onSuccess();
    } catch (err) {
      console.error(err);
      error("Failed to save member details.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 20 }}
        className="bg-white rounded-2xl shadow-2xl w-full max-w-xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="flex items-center justify-between p-6 border-b border-gray-100 bg-gray-50/50">
          <h2 className="text-xl font-semibold text-gray-900">
            {member ? 'Edit Member' : 'Add New Member'}
          </h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-500 transition-colors">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto p-6 flex-1">
          <form id="member-form" onSubmit={handleSubmit} className="space-y-4">
            
            {/* Chapter Selection */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1 flex items-center">
                <Building2 className="w-4 h-4 mr-1 text-bni-red" />
                Chapter
              </label>
              {chapters.length > 0 ? (
                <div className="space-y-2">
                  <select
                    value={formData.chapter}
                    onChange={(e) => handleChapterChange(e.target.value)}
                    className="block w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:ring-bni-red focus:border-bni-red font-medium text-gray-800"
                  >
                    <option value="">-- Select Chapter --</option>
                    {chapters.map(c => (
                      <option key={c.id} value={c.name}>
                        {c.name} (Prefix: {c.prefix} ➔ {c.prefix}1, {c.prefix}2...)
                      </option>
                    ))}
                    <option value="custom">Other / Custom Chapter</option>
                  </select>
                  {formData.chapter === 'custom' && (
                    <Input
                      placeholder="Type custom chapter name..."
                      value=""
                      onChange={(e) => handleChapterChange(e.target.value)}
                      autoFocus
                    />
                  )}
                </div>
              ) : (
                <Input
                  placeholder="e.g. Sunrise, Achievers"
                  value={formData.chapter}
                  onChange={(e) => handleChapterChange(e.target.value)}
                />
              )}
            </div>

            <div className="grid grid-cols-1 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Member Code
                </label>
                <div className="flex items-center space-x-2">
                  <Input
                    placeholder="e.g. S1, A1, E15"
                    value={formData.memberCode}
                    onChange={(e) => setFormData({...formData, memberCode: e.target.value.toUpperCase()})}
                    className="font-mono uppercase font-bold"
                  />
                  {formData.chapter && (
                    <button
                      type="button"
                      onClick={() => {
                        const sug = getSuggestedCodeForChapter(formData.chapter);
                        if (sug) setFormData(prev => ({ ...prev, memberCode: sug }));
                      }}
                      className="shrink-0 px-3 py-2 text-xs font-semibold text-bni-red hover:bg-red-50 border border-red-200 rounded-lg flex items-center transition-colors"
                      title="Auto-generate next available code for this chapter"
                    >
                      <Sparkles className="w-3.5 h-3.5 mr-1" />
                      Auto Next
                    </button>
                  )}
                </div>
                <p className="text-xs text-gray-500 mt-1">
                  Code prefix uses chapter's first letter (e.g. <b>S1</b> for Sunrise, <b>A1</b> for Achievers).
                </p>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Member Name <span className="text-gray-400 font-normal">(Optional - enter now or later)</span>
                </label>
                <Input
                  placeholder="Leave blank to enter name later"
                  value={formData.memberName}
                  onChange={(e) => setFormData({...formData, memberName: e.target.value})}
                />
                <p className="text-xs text-gray-500 mt-1">
                  You can leave this blank for extra member slots and enter the name later.
                </p>
              </div>
            </div>

            <div className="pt-2">
              <label className="flex items-center space-x-3 cursor-pointer group">
                <div className={`w-6 h-6 rounded flex items-center justify-center border transition-colors ${formData.isCaptain ? 'bg-bni-red border-bni-red' : 'bg-gray-50 border-gray-300 group-hover:border-bni-red'}`}>
                  {formData.isCaptain && <Check className="w-4 h-4 text-white" />}
                </div>
                <input 
                  type="checkbox" 
                  className="hidden" 
                  checked={formData.isCaptain}
                  onChange={(e) => setFormData({...formData, isCaptain: e.target.checked})}
                />
                <div>
                  <span className="text-sm font-medium text-gray-900 block">Is Captain?</span>
                  <span className="text-xs text-gray-500">Designate this member as a chapter captain.</span>
                </div>
              </label>
            </div>

          </form>
        </div>

        <div className="p-6 border-t border-gray-100 bg-gray-50/50 flex justify-end space-x-3 shrink-0">
          <Button variant="outline" onClick={onClose} className="w-24">Cancel</Button>
          <Button type="submit" form="member-form" isLoading={loading} className="min-w-[120px]">
            {member ? 'Save Changes' : 'Add Member'}
          </Button>
        </div>
      </motion.div>
    </div>
  );
}
