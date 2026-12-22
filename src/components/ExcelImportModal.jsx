import React, { useState, useRef, useCallback, useEffect } from 'react';
import * as XLSX from 'xlsx';
import { collection, doc, writeBatch, getDocs, setDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { 
  X, UploadCloud, AlertCircle, CheckCircle2, FileSpreadsheet, Building2 
} from 'lucide-react';
import { motion } from 'framer-motion';

export default function ExcelImportModal({ isOpen, onClose, onSuccess, preselectedChapter = null }) {
  const [file, setFile] = useState(null);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(0); // 0 to 100
  const [results, setResults] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  
  // Chapter State
  const [chapters, setChapters] = useState([]);
  const [selectedChapterId, setSelectedChapterId] = useState('');
  const [isNewChapterMode, setIsNewChapterMode] = useState(false);
  const [newChapterName, setNewChapterName] = useState('');
  const [newChapterPrefix, setNewChapterPrefix] = useState('');
  const [newChapterMembersPerTable, setNewChapterMembersPerTable] = useState(2);
  const [startFromOne, setStartFromOne] = useState(true);

  const fileInputRef = useRef(null);

  // Fetch chapters when modal opens
  useEffect(() => {
    if (!isOpen) return;

    async function loadChapters() {
      try {
        const snap = await getDocs(collection(db, 'chapters'));
        const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        list.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        setChapters(list);

        if (preselectedChapter) {
          setSelectedChapterId(preselectedChapter.id);
        } else if (list.length > 0) {
          setSelectedChapterId(list[0].id);
        } else {
          setSelectedChapterId('');
          setIsNewChapterMode(true);
        }
      } catch (err) {
        console.error("Failed to load chapters in modal", err);
      }
    }

    loadChapters();
  }, [isOpen, preselectedChapter]);

  const handleDragOver = useCallback((e) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((e) => {
    e.preventDefault();
    setIsDragging(false);
  }, []);

  const handleDrop = useCallback((e) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      setFile(e.dataTransfer.files[0]);
      setResults(null);
      setProgress(0);
    }
  }, []);

  if (!isOpen) return null;

  const handleFileChange = (e) => {
    if (e.target.files && e.target.files[0]) {
      setFile(e.target.files[0]);
      setResults(null);
      setProgress(0);
    }
  };

  const handleNewChapterNameChange = (e) => {
    const val = e.target.value;
    const autoPrefix = val.trim().charAt(0).toUpperCase();
    setNewChapterName(val);
    if (!newChapterPrefix || newChapterPrefix === newChapterName.trim().charAt(0).toUpperCase()) {
      setNewChapterPrefix(autoPrefix);
    }
  };

  // Get active chapter info
  const activeChapterInfo = () => {
    if (isNewChapterMode) {
      const p = (newChapterPrefix.trim() || newChapterName.trim().charAt(0) || 'S').toUpperCase();
      return {
        name: newChapterName.trim() || 'New Chapter',
        prefix: p
      };
    }
    if (selectedChapterId === 'auto') {
      return {
        name: 'Auto-detect from Excel',
        prefix: 'First letter of chapter'
      };
    }
    const found = chapters.find(c => c.id === selectedChapterId);
    if (found) {
      return {
        name: found.name,
        prefix: (found.prefix || found.name.charAt(0)).toUpperCase()
      };
    }
    return { name: 'Default', prefix: 'S' };
  };

  const handleImport = async () => {
    if (!file) return;

    if (isNewChapterMode && !newChapterName.trim()) {
      alert("Please enter a Chapter Name for this meeting.");
      return;
    }

    setLoading(true);
    setProgress(10);
    try {
      // 1. If user typed a new chapter inline, create it in chapters collection
      let targetChapterName = '';
      let targetChapterPrefix = '';

      if (isNewChapterMode) {
        targetChapterName = newChapterName.trim();
        targetChapterPrefix = (newChapterPrefix.trim() || newChapterName.trim().charAt(0)).toUpperCase();

        const chapterDocRef = doc(collection(db, 'chapters'));
        await setDoc(chapterDocRef, {
          name: targetChapterName,
          prefix: targetChapterPrefix,
          membersPerTable: parseInt(newChapterMembersPerTable, 10) || 2,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        });
      } else if (selectedChapterId && selectedChapterId !== 'auto') {
        const found = chapters.find(c => c.id === selectedChapterId);
        if (found) {
          targetChapterName = found.name;
          targetChapterPrefix = (found.prefix || found.name.charAt(0)).toUpperCase();
        }
      }

      const data = await file.arrayBuffer();
      setProgress(30);
      
      const workbook = XLSX.read(data, { type: 'array' });
      const firstSheetName = workbook.SheetNames[0];
      const worksheet = workbook.Sheets[firstSheetName];
      const rawData = XLSX.utils.sheet_to_json(worksheet, { header: 1 });

      let successCount = 0;
      let duplicateCount = 0;
      let failedCount = 0;
      let totalRowsParsed = 0;
      
      setProgress(50);
      
      const membersRef = collection(db, 'members');
      const membersToCreate = [];

      const existingDocs = await getDocs(membersRef);
      const existingMembers = existingDocs.docs.map(d => d.data());
      
      // Calculate max number for every prefix in existing database
      // e.g. { 'S': 60, 'A': 25, 'N': 10 }
      const prefixMaxNums = {};
      if (!startFromOne) {
        existingMembers.forEach(m => {
          if (m.memberCode) {
            const match = m.memberCode.trim().match(/^([a-zA-Z]+)(\d+)$/);
            if (match) {
              const p = match[1].toUpperCase();
              const num = parseInt(match[2], 10);
              if (!isNaN(num) && num > (prefixMaxNums[p] || 0)) {
                prefixMaxNums[p] = num;
              }
            }
          }
        });
      }
      
      setProgress(70);

      // Find header row index
      let headerRowIndex = -1;
      let headers = [];
      for (let i = 0; i < Math.min(rawData.length, 20); i++) {
        const rowArr = rawData[i] || [];
        const rowStrs = rowArr.map(c => String(c || '').toLowerCase().trim());
        if (rowStrs.some(s => s.includes('name') || s.includes('mob') || s.includes('phone') || s.includes('contact') || s === 'member' || s === 'fname' || s === 'lname')) {
           headerRowIndex = i;
           headers = rowStrs;
           break;
        }
      }

      let useIndexFallback = false;
      if (headerRowIndex === -1) {
        headerRowIndex = -1; 
        useIndexFallback = true;
      }

      for (let i = headerRowIndex + 1; i < rawData.length; i++) {
        const rowArr = rawData[i];
        if (!rowArr || rowArr.length === 0 || rowArr.every(c => !String(c).trim())) continue;
        
        totalRowsParsed++;

        let memberName = '';
        let firstName = '';
        let lastName = '';
        let phoneStr = '';
        let rowChapterStr = targetChapterName || '';
        let memberCodeStr = '';
        let srNoStr = '';
        let providedCode = false;

        const isPhoneLike = (v) => /^[\d\s+\-()]{7,}$/.test(v);

        if (useIndexFallback) {
           if (rowArr.length > 1 && !isNaN(parseInt(rowArr[0])) && String(rowArr[0]).length < 5) {
             srNoStr = String(rowArr[0]).trim();
             const c1 = String(rowArr[1] || '').trim();
             const c2 = String(rowArr[2] || '').trim();
             const c3 = String(rowArr[3] || '').trim();
             if (c2 && !isPhoneLike(c2)) {
               memberName = [c1, c2].filter(Boolean).join(' ');
               if (c3 && isPhoneLike(c3)) phoneStr = c3;
             } else {
               memberName = c1;
               if (c2 && isPhoneLike(c2)) phoneStr = c2;
             }
           } else {
             const c0 = String(rowArr[0] || '').trim();
             const c1 = String(rowArr[1] || '').trim();
             const c2 = String(rowArr[2] || '').trim();
             if (c1 && !isPhoneLike(c1)) {
               memberName = [c0, c1].filter(Boolean).join(' ');
               if (c2 && isPhoneLike(c2)) phoneStr = c2;
             } else {
               memberName = c0;
               if (c1 && isPhoneLike(c1)) phoneStr = c1;
             }
           }
        } else {
          for (let j = 0; j < headers.length; j++) {
             const header = headers[j];
             const val = String(rowArr[j] || '').trim();
             if (!header || !val) continue;

             const isNonMemberName = header.includes('firm') || header.includes('company') || header.includes('business') || header.includes('category') || header.includes('categiri');

             if (!isNonMemberName && (header.includes('first') || header === 'fname' || header === 'f name')) {
                if (!firstName) firstName = val;
             } else if (!isNonMemberName && (header.includes('last') || header === 'lname' || header === 'l name' || header.includes('surname'))) {
                if (!lastName) lastName = val;
             } else if (!isNonMemberName && (header === 'name' || header === 'member' || header === 'member name' || header.includes('full name') || header.includes('name'))) {
                if (!memberName) memberName = val; 
             } else if (header.includes('mob') || header.includes('phone') || header.includes('contact') || header.includes('whatsapp') || header.includes('cell')) {
                if (!phoneStr) phoneStr = val;
             } else if (header.includes('chapter')) {
                if (!rowChapterStr) rowChapterStr = val;
             } else if (header === 'column1' || header.includes('code')) {
                if (!memberCodeStr) {
                  memberCodeStr = val;
                  providedCode = true;
                }
             } else if (header.includes('sr') || header === 'no' || header === 'no.' || header.includes('serial')) {
                if (!srNoStr) {
                  srNoStr = val;
                }
             }
          }

          if (firstName || lastName) {
            memberName = [firstName, lastName].filter(Boolean).join(' ');
          }
        }

        if (!rowChapterStr) {
          rowChapterStr = targetChapterName || 'No Chapter';
        }

        // Determine effective prefix for this row
        let effectivePrefix = targetChapterPrefix;
        if (!effectivePrefix) {
          if (rowChapterStr && rowChapterStr !== 'No Chapter') {
            const matched = chapters.find(c => c.name?.toLowerCase() === rowChapterStr.toLowerCase());
            effectivePrefix = matched?.prefix || rowChapterStr.trim().charAt(0).toUpperCase();
          } else {
            effectivePrefix = 'S';
          }
        }

        // Generate Member Code: [Prefix][Number], e.g. S1, A1...
        if (!memberCodeStr) {
          if (srNoStr && !isNaN(parseInt(srNoStr))) {
            const srNum = parseInt(srNoStr, 10);
            memberCodeStr = `${effectivePrefix}${srNum}`;
            prefixMaxNums[effectivePrefix] = Math.max(prefixMaxNums[effectivePrefix] || 0, srNum);
          } else {
            prefixMaxNums[effectivePrefix] = (prefixMaxNums[effectivePrefix] || 0) + 1;
            memberCodeStr = `${effectivePrefix}${prefixMaxNums[effectivePrefix]}`;
          }
        }
        
        if (!memberName) {
          failedCount++;
          continue;
        }

        // Duplicate Check 1: Exact Member Code match
        const isCodeDuplicate = existingMembers.some(m => m.memberCode === memberCodeStr);
        if (isCodeDuplicate && providedCode) {
          duplicateCount++;
          continue;
        }

        // Duplicate Check 2: Same Name within the Same Chapter
        const isNameDuplicate = existingMembers.some(m => 
          m.memberName?.toLowerCase() === memberName.toLowerCase() && 
          m.chapter?.toLowerCase() === rowChapterStr.toLowerCase() &&
          rowChapterStr !== 'No Chapter'
        );
        
        if (isNameDuplicate) {
          duplicateCount++;
          continue;
        }

        existingMembers.push({
          memberCode: memberCodeStr,
          memberName: memberName,
          chapter: rowChapterStr,
          phoneNumber: phoneStr
        });

        membersToCreate.push({
          memberCode: memberCodeStr,
          memberName: memberName,
          chapter: rowChapterStr,
          phoneNumber: phoneStr,
          isCaptain: false,
          status: 'Active',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        });
        successCount++;
      }
      
      setProgress(85);

      if (membersToCreate.length > 0) {
        const chunkSize = 400;
        for (let i = 0; i < membersToCreate.length; i += chunkSize) {
          const chunk = membersToCreate.slice(i, i + chunkSize);
          const batch = writeBatch(db);
          chunk.forEach(memberPayload => {
            const newMemberRef = doc(membersRef);
            batch.set(newMemberRef, memberPayload);
          });
          await batch.commit();
        }
      }
      
      setProgress(100);

      setResults({
        total: totalRowsParsed,
        success: successCount,
        duplicates: duplicateCount,
        failed: failedCount
      });

      if (successCount > 0) {
        onSuccess();
      }

    } catch (error) {
      console.error("Error importing Excel:", error);
      alert("Failed to process the file. Ensure it matches the expected format.");
    } finally {
      setLoading(false);
    }
  };

  const currInfo = activeChapterInfo();

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden border border-gray-100 max-h-[92vh] flex flex-col"
      >
        <div className="flex items-center justify-between p-6 border-b border-gray-100 bg-gray-50/50 shrink-0">
          <div className="flex items-center space-x-2">
            <div className="w-8 h-8 rounded-lg bg-red-100 text-bni-red flex items-center justify-center">
              <UploadCloud className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-gray-900">Import Members (Excel / CSV)</h2>
              <p className="text-xs text-gray-500">Auto-assigns chapter codes like S1, A1...</p>
            </div>
          </div>
          <button 
            onClick={onClose} 
            disabled={loading} 
            className="text-gray-400 hover:text-gray-500 transition-colors disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 bg-white relative overflow-y-auto flex-1 space-y-5">
          
          {/* Progress Overlay */}
          {loading && (
            <div className="absolute inset-0 bg-white/90 backdrop-blur-sm z-10 flex flex-col items-center justify-center p-8">
               <div className="w-full max-w-xs">
                 <div className="flex justify-between text-sm font-medium text-gray-700 mb-2">
                   <span>Processing File...</span>
                   <span>{progress}%</span>
                 </div>
                 <div className="w-full bg-gray-200 rounded-full h-2.5 overflow-hidden">
                   <div 
                     className="bg-bni-red h-2.5 rounded-full transition-all duration-300 ease-out" 
                     style={{ width: `${progress}%` }}
                   ></div>
                 </div>
                 <p className="text-xs text-gray-500 mt-4 text-center animate-pulse">
                   Please don't close this window
                 </p>
               </div>
            </div>
          )}

          {!results ? (
            <div className="space-y-5">
              
              {/* Chapter Selection Box */}
              <div className="bg-gray-50 border border-gray-200 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-gray-700 uppercase tracking-wider flex items-center">
                    <Building2 className="w-4 h-4 mr-1.5 text-bni-red" />
                    Meeting Chapter
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setIsNewChapterMode(!isNewChapterMode);
                      if (!isNewChapterMode) setSelectedChapterId('');
                    }}
                    className="text-xs text-bni-red font-semibold hover:underline flex items-center"
                  >
                    {isNewChapterMode ? "Select Existing Chapter" : "+ Add New Chapter"}
                  </button>
                </div>

                {!isNewChapterMode ? (
                  <div>
                    <select
                      value={selectedChapterId}
                      onChange={(e) => setSelectedChapterId(e.target.value)}
                      className="block w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:ring-bni-red focus:border-bni-red font-medium text-gray-800"
                    >
                      {chapters.map(c => (
                        <option key={c.id} value={c.id}>
                          {c.name} — ({c.prefix}1, {c.prefix}2... | {c.membersPerTable || 2} per table)
                        </option>
                      ))}
                      <option value="auto">Auto-detect from Excel 'Chapter' Column</option>
                    </select>
                  </div>
                ) : (
                  <div className="space-y-3 pt-1">
                    <div className="grid grid-cols-4 gap-2">
                      <div className="col-span-2">
                        <label className="block text-[11px] font-medium text-gray-600 mb-1">
                          Chapter Name
                        </label>
                        <Input
                          placeholder="e.g. Sunrise, Achievers"
                          value={newChapterName}
                          onChange={handleNewChapterNameChange}
                          className="text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-gray-600 mb-1">
                          Prefix
                        </label>
                        <Input
                          placeholder="e.g. S, A"
                          value={newChapterPrefix}
                          onChange={(e) => setNewChapterPrefix(e.target.value.toUpperCase())}
                          className="text-sm font-mono uppercase font-bold"
                          maxLength={3}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-gray-600 mb-1" title="Members per Table">
                          Per Table
                        </label>
                        <Input
                          type="number"
                          min={1}
                          max={10}
                          value={newChapterMembersPerTable}
                          onChange={(e) => setNewChapterMembersPerTable(Math.max(1, parseInt(e.target.value, 10) || 1))}
                          className="text-sm text-center font-bold"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* Live Preview of Code generation */}
                <div className="flex flex-col gap-2 text-xs pt-2 px-1 text-gray-600 border-t border-gray-200">
                  <div className="flex items-center justify-between">
                    <span>Codes will be generated as:</span>
                    <span className="font-mono font-bold text-bni-red bg-red-50 border border-red-200 px-2 py-0.5 rounded">
                      {currInfo.prefix}1, {currInfo.prefix}2, {currInfo.prefix}3...
                    </span>
                  </div>
                  <label className="flex items-center space-x-2 cursor-pointer select-none text-gray-700">
                    <input
                      type="checkbox"
                      checked={startFromOne}
                      onChange={(e) => setStartFromOne(e.target.checked)}
                      className="rounded border-gray-300 text-bni-red focus:ring-bni-red"
                    />
                    <span>Start numbering from <b>{currInfo.prefix}1</b> (from the beginning)</span>
                  </label>
                </div>
              </div>

              {/* Drag & Drop File Zone */}
              <div 
                className={`border-2 border-dashed rounded-xl p-6 text-center transition-all duration-200 group
                  ${isDragging ? 'border-bni-red bg-red-50/50' : 'border-gray-200 hover:border-red-200 hover:bg-red-50/30 cursor-pointer'}`}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                onClick={() => !loading && fileInputRef.current?.click()}
              >
                <div className="bg-gray-50 w-12 h-12 rounded-full flex items-center justify-center mx-auto mb-3 group-hover:bg-white transition-colors">
                  {file ? (
                    <FileSpreadsheet className="w-6 h-6 text-green-500" />
                  ) : (
                    <UploadCloud className={`w-6 h-6 ${isDragging ? 'text-bni-red' : 'text-gray-400 group-hover:text-bni-red'}`} />
                  )}
                </div>
                <p className="text-sm font-semibold text-gray-900">
                  {file ? file.name : "Drag and drop your Excel or CSV file here"}
                </p>
                <p className="text-xs text-gray-500 mt-1">
                  {file ? `${(file.size / 1024).toFixed(1)} KB` : "or click to browse (.xlsx, .xls, .csv)"}
                </p>
                <input 
                  type="file" 
                  ref={fileInputRef} 
                  onChange={handleFileChange} 
                  accept=".xlsx, .xls, .csv, text/csv, application/vnd.ms-excel, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  className="hidden"
                />
              </div>

              {/* Information Note */}
              <div className="bg-blue-50/60 rounded-xl p-3.5 flex items-start border border-blue-100">
                <AlertCircle className="w-4 h-4 text-blue-500 mt-0.5 mr-2.5 shrink-0" />
                <div className="text-xs text-blue-800 space-y-1">
                  <p className="font-semibold text-blue-900">Excel / CSV Column Guidelines:</p>
                  <p className="text-blue-700">Columns: <b>Name</b> (or <b>First Name</b> &amp; <b>Last Name</b>), <b>Mobile Number</b> (optional)</p>
                  <p className="text-gray-600">
                    Codes will be auto-assigned as <b>{currInfo.prefix}1, {currInfo.prefix}2, {currInfo.prefix}3...</b>
                  </p>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex justify-end space-x-3 pt-2">
                <Button variant="outline" onClick={onClose} className="w-24">Cancel</Button>
                <Button onClick={handleImport} disabled={!file || loading} className="w-36">
                  Import Data
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-6 py-4">
              <motion.div 
                initial={{ scale: 0.8, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                className="text-center"
              >
                <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
                  <CheckCircle2 className="w-8 h-8 text-green-600" />
                </div>
                <h3 className="text-xl font-semibold text-gray-900">Import Complete</h3>
                <p className="text-sm text-gray-500 mt-1">Members imported for chapter: <b>{currInfo.name}</b></p>
              </motion.div>

              <div className="grid grid-cols-2 gap-4">
                <div className="bg-gray-50 p-4 rounded-xl border border-gray-100 text-center">
                  <div className="text-3xl font-bold text-gray-900">{results.total}</div>
                  <div className="text-xs font-medium text-gray-500 uppercase tracking-wider mt-2">Total Rows</div>
                </div>
                <div className="bg-green-50 p-4 rounded-xl border border-green-100 text-center">
                  <div className="text-3xl font-bold text-green-700">{results.success}</div>
                  <div className="text-xs font-medium text-green-600 uppercase tracking-wider mt-2">Imported</div>
                </div>
                <div className="bg-amber-50 p-4 rounded-xl border border-amber-100 text-center">
                  <div className="text-3xl font-bold text-amber-700">{results.duplicates}</div>
                  <div className="text-xs font-medium text-amber-600 uppercase tracking-wider mt-2">Duplicates</div>
                </div>
                <div className="bg-red-50 p-4 rounded-xl border border-red-100 text-center">
                  <div className="text-3xl font-bold text-red-700">{results.failed}</div>
                  <div className="text-xs font-medium text-red-600 uppercase tracking-wider mt-2">Failed/Invalid</div>
                </div>
              </div>

              <div className="pt-2">
                <Button className="w-full" onClick={onClose} size="lg">
                  Done
                </Button>
              </div>
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
}
