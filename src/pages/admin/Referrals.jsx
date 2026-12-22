import React, { useState, useEffect, useCallback } from 'react';
import { Button } from '../../components/ui/Button';
import { Skeleton } from '../../components/ui/Skeleton';
import { Search, Handshake, Plus, X, UserPlus, Download, Trash2, AlertTriangle } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { collection, getDocs, addDoc, query, orderBy, serverTimestamp, writeBatch, deleteField } from 'firebase/firestore';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { db } from '../../lib/firebase';
import { useToast } from '../../contexts/ToastContext';
import { mergeTableReferralsIntoRounds } from '../../utils/referralsHelper';

const parseCode = (code) => {
  const match = (code || '').trim().toUpperCase().match(/^([A-Z]+)?(\d+)?(.*)$/);
  return {
    prefix: match?.[1] || '',
    num: match?.[2] ? parseInt(match[2], 10) : 0
  };
};

export default function Referrals() {
  const [members, setMembers] = useState([]);
  const [rounds, setRounds] = useState([]);
  const [manualReferrals, setManualReferrals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [chapterFilter, setChapterFilter] = useState('');

  const [selectedMember, setSelectedMember] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isClearModalOpen, setIsClearModalOpen] = useState(false);
  const [isClearing, setIsClearing] = useState(false);

  const { success, error } = useToast();

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const roundsQuery = query(collection(db, 'rounds'), orderBy('roundNumber', 'asc'));
      const [membersSnap, roundsSnap, manualSnap, tableRefsSnap] = await Promise.all([
        getDocs(collection(db, 'members')),
        getDocs(roundsQuery),
        getDocs(collection(db, 'manual_referrals')),
        getDocs(collection(db, 'table_referrals'))
      ]);

      const membersData = membersSnap.docs.map(d => ({ id: d.id, ...d.data() }));
      const rawRoundsData = roundsSnap.docs.map(d => ({ id: d.id, ...d.data() }));
      const tableRefsData = tableRefsSnap.docs.map(d => d.data());
      const roundsData = mergeTableReferralsIntoRounds(rawRoundsData, tableRefsData);
      const manualData = manualSnap.docs.map(d => ({ id: d.id, ...d.data() }));

      setMembers(membersData);
      setRounds(roundsData);
      setManualReferrals(manualData);
    } catch (err) {
      console.error(err);
      // Collections might not exist yet, that's fine
      error("Failed to load referrals data");
    } finally {
      setLoading(false);
    }
  }, [error]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Compute aggregated referrals
  // Returns: { [receiverId]: [giverId1, giverId2, ...] }
  const getAggregatedReferrals = () => {
    const agg = {};
    members.forEach(m => agg[m.id] = []);

    // From rounds
    rounds.forEach(round => {
      if (!round.referrals) return;
      Object.values(round.referrals).forEach(tableRefs => {
        // tableRefs = { giverId: [receiverId1, receiverId2] }
        Object.entries(tableRefs).forEach(([giverId, receivers]) => {
          if (Array.isArray(receivers)) {
            receivers.forEach(recId => {
              if (agg[recId]) agg[recId].push({ giverId, source: `Round ${round.roundNumber}` });
            });
          }
        });
      });
    });

    // From manual_referrals
    manualReferrals.forEach(mr => {
      if (agg[mr.receiverId]) {
        agg[mr.receiverId].push({ giverId: mr.giverId, source: 'Manual Add' });
      }
    });

    return agg;
  };

  const aggregated = getAggregatedReferrals();

  const uniqueChapters = Array.from(new Set(members.map(m => m.chapter).filter(Boolean))).sort();

  const allowedMembers = members.filter(m => {
    if (!m.memberCode) return false;
    if (chapterFilter && m.chapter !== chapterFilter) return false;
    return true;
  });

  const filteredMembers = allowedMembers.filter(m =>
    (m.memberName || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
    (m.memberCode || '').toLowerCase().includes(searchQuery.toLowerCase())
  ).sort((a, b) => {
    const countA = aggregated[a.id]?.length || 0;
    const countB = aggregated[b.id]?.length || 0;
    if (countB !== countA) {
      return countB - countA; // Sort by most referrals first
    }
    const aP = parseCode(a.memberCode);
    const bP = parseCode(b.memberCode);
    if (aP.prefix !== bP.prefix) return aP.prefix.localeCompare(bP.prefix);
    return aP.num - bP.num;
  });

  const handleClearAllReferrals = async () => {
    setIsClearing(true);
    try {
      const [manualSnap, tableRefsSnap, roundsSnap] = await Promise.all([
        getDocs(collection(db, 'manual_referrals')),
        getDocs(collection(db, 'table_referrals')),
        getDocs(collection(db, 'rounds'))
      ]);

      const ops = [];
      manualSnap.forEach((docSnap) => ops.push({ type: 'delete', ref: docSnap.ref }));
      tableRefsSnap.forEach((docSnap) => ops.push({ type: 'delete', ref: docSnap.ref }));
      roundsSnap.forEach((docSnap) => ops.push({ type: 'clearRound', ref: docSnap.ref }));

      const chunkSize = 400;
      for (let i = 0; i < ops.length; i += chunkSize) {
        const chunk = ops.slice(i, i + chunkSize);
        const batch = writeBatch(db);
        chunk.forEach(op => {
          if (op.type === 'delete') batch.delete(op.ref);
          else batch.update(op.ref, { referrals: deleteField() });
        });
        await batch.commit();
      }

      success("All referrals have been cleared successfully.");
      setIsClearModalOpen(false);
      fetchData();
    } catch (err) {
      console.error(err);
      error("Failed to clear referrals");
    } finally {
      setIsClearing(false);
    }
  };

  const handleExportPDF = () => {
    const doc = new jsPDF();

    const sortedMembers = [...allowedMembers].sort((a, b) => {
      const aP = parseCode(a.memberCode);
      const bP = parseCode(b.memberCode);
      if (aP.prefix !== bP.prefix) return aP.prefix.localeCompare(bP.prefix);
      return aP.num - bP.num;
    });

    let totalReferrals = 0;
    sortedMembers.forEach(member => {
      totalReferrals += (aggregated[member.id] || []).length;
    });

    doc.setFontSize(18);
    doc.text("Referrals Report", 14, 22);

    doc.setFontSize(11);
    doc.setTextColor(100);
    doc.text(`Total Referrals: ${totalReferrals}`, 14, 30);
    doc.text(`Generated on: ${new Date().toLocaleString()}`, 14, 36);

    const tableData = [];
    let srNo = 1;



    sortedMembers.forEach(member => {
      const refs = aggregated[member.id] || [];
      if (refs.length > 0) {
        refs.forEach((ref, index) => {
          const giver = members.find(m => m.id === ref.giverId);
          let giverText = 'Unknown (-)';
          if (giver) {
             let gCode = giver.memberCode || '-';
             if (gCode.toUpperCase().startsWith('N')) {
               gCode = gCode.substring(1);
             }
             giverText = `${giver.memberName} (${gCode})`;
             if (giver.phoneNumber) {
               giverText += ` - ${giver.phoneNumber}`;
             }
          }

          if (index === 0) {
            tableData.push([
              { content: srNo++, rowSpan: refs.length, styles: { valign: 'middle' } },
              { content: `${member.memberName} (${member.memberCode || '-'})`, rowSpan: refs.length, styles: { valign: 'middle', fontStyle: 'bold' } },
              giverText,
              ref.source
            ]);
          } else {
            tableData.push([
              giverText,
              ref.source
            ]);
          }
        });
      } else {
        tableData.push([
          { content: srNo++, styles: { valign: 'middle' } },
          { content: `${member.memberName} (${member.memberCode || '-'})`, styles: { valign: 'middle', fontStyle: 'bold' } },
          '-',
          '-'
        ]);
      }
    });

    autoTable(doc, {
      startY: 42,
      head: [['Sr No', 'Receiver (Got Referral)', 'Giver (Gave Referral)', 'Source']],
      body: tableData,
      theme: 'grid',
      headStyles: { fillColor: [220, 38, 38] }, // bni-red
      styles: { fontSize: 9 },
    });

    // Preview the PDF in a new tab instead of saving it directly
    window.open(doc.output('bloburl'), '_blank');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-gray-900">Global Referrals</h1>
          <p className="text-sm text-gray-500">Track and manage all referrals received by members.</p>
        </div>
        <div className="flex gap-2">
          <Button onClick={() => setIsClearModalOpen(true)} className="flex items-center gap-2 bg-red-600 hover:bg-red-700 text-white">
            <Trash2 className="w-4 h-4" />
            Clear All Referrals
          </Button>
          <Button onClick={handleExportPDF} className="flex items-center gap-2">
            <Download className="w-4 h-4" />
            Export to PDF
          </Button>
        </div>
      </div>

      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-4 flex flex-col sm:flex-row gap-4 items-center justify-between">
        <div className="relative max-w-md w-full">
          <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
            <Search className="h-5 w-5 text-gray-400" />
          </div>
          <input
            type="text"
            className="block w-full pl-10 pr-3 py-2 border border-gray-300 rounded-lg leading-5 bg-white placeholder-gray-500 focus:outline-none focus:placeholder-gray-400 focus:ring-1 focus:ring-bni-red focus:border-bni-red sm:text-sm transition-colors"
            placeholder="Search by name or code (e.g. S1, A1)..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        {uniqueChapters.length > 0 && (
          <div className="flex items-center space-x-2 w-full sm:w-auto">
            <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider shrink-0">Chapter:</span>
            <select
              value={chapterFilter}
              onChange={(e) => setChapterFilter(e.target.value)}
              className="px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:ring-bni-red focus:border-bni-red font-medium text-gray-700"
            >
              <option value="">All Chapters</option>
              {uniqueChapters.map(chap => (
                <option key={chap} value={chap}>{chap}</option>
              ))}
            </select>
          </div>
        )}
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="bg-white rounded-2xl p-6 shadow-sm border border-gray-100 h-32">
              <Skeleton className="h-6 w-3/4 mb-4" />
              <Skeleton className="h-4 w-1/2" />
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filteredMembers.map(member => {
            const count = aggregated[member.id]?.length || 0;
            return (
              <motion.div
                key={member.id}
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                onClick={() => {
                  setSelectedMember(member);
                  setIsModalOpen(true);
                }}
                className="bg-white rounded-xl p-5 border border-gray-100 shadow-sm hover:shadow-md hover:border-blue-200 transition-all cursor-pointer group flex flex-col justify-between"
              >
                <div>
                  <div className="flex justify-between items-start mb-2">
                    <h3 className="font-bold text-gray-900 group-hover:text-blue-600 transition-colors line-clamp-1">{member.memberName}</h3>
                  </div>
                  <div className="text-xs text-gray-500 mb-4 font-mono">{member.memberCode} • {member.chapter}</div>
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-gray-50 mt-auto">
                  <div className="flex items-center text-sm font-medium text-gray-600">
                    <Handshake className="w-4 h-4 mr-1.5 text-gray-400" />
                    Received
                  </div>
                  <span className={`px-2.5 py-1 rounded-md text-xs font-bold ${count > 0 ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'}`}>
                    {count} Referrals
                  </span>
                </div>
              </motion.div>
            );
          })}
        </div>
      )}

      {isModalOpen && selectedMember && (
        <MemberReferralsModal
          isOpen={isModalOpen}
          onClose={() => setIsModalOpen(false)}
          member={selectedMember}
          referralsReceived={aggregated[selectedMember.id] || []}
          allMembers={members}
          onSuccess={fetchData}
        />
      )}

      {/* Clear Referrals Modal */}
      <AnimatePresence>
        {isClearModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden"
            >
              <div className="p-6">
                <div className="w-12 h-12 rounded-full bg-red-100 flex items-center justify-center mb-4 mx-auto">
                  <AlertTriangle className="w-6 h-6 text-red-600" />
                </div>
                <h3 className="text-xl font-bold text-center text-gray-900 mb-2">Clear All Referrals?</h3>
                <p className="text-center text-gray-500 text-sm mb-6">
                  Are you sure you want to delete all referrals? This action cannot be undone and will permanently remove all referral data from both rounds and manual additions.
                </p>
                <div className="flex gap-3">
                  <Button
                    variant="outline"
                    className="flex-1"
                    onClick={() => setIsClearModalOpen(false)}
                    disabled={isClearing}
                  >
                    Cancel
                  </Button>
                  <Button
                    className="flex-1 bg-red-600 hover:bg-red-700 text-white"
                    onClick={handleClearAllReferrals}
                    isLoading={isClearing}
                  >
                    Yes, Clear All
                  </Button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

function MemberReferralsModal({ isOpen, onClose, member, referralsReceived, allMembers, onSuccess }) {
  const [selectedGiverIds, setSelectedGiverIds] = useState([]);
  const [giverSearchQuery, setGiverSearchQuery] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { success, error } = useToast();

  const handleAddReferrals = async () => {
    if (selectedGiverIds.length === 0) {
      error("Please select at least one member who gave a referral");
      return;
    }

    setIsSubmitting(true);
    try {
      // Create all manual referrals in parallel
      const promises = selectedGiverIds.map(giverId =>
        addDoc(collection(db, 'manual_referrals'), {
          receiverId: member.id,
          giverId: giverId,
          addedAt: serverTimestamp()
        })
      );

      await Promise.all(promises);

      success(`Successfully added ${selectedGiverIds.length} manual referrals!`);
      setSelectedGiverIds([]);
      setGiverSearchQuery('');
      onSuccess(); // Re-fetch all data to show updated list
    } catch (err) {
      console.error(err);
      error("Failed to add referrals.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const toggleGiver = (id) => {
    if (selectedGiverIds.includes(id)) {
      setSelectedGiverIds(selectedGiverIds.filter(x => x !== id));
    } else {
      setSelectedGiverIds([...selectedGiverIds, id]);
    }
  };

  const availableGivers = allMembers
    .filter(m => m.id !== member.id && !!m.memberCode)
    .filter(m => {
      if (!giverSearchQuery.trim()) return true;
      const searchTerms = giverSearchQuery.split(',').map(t => t.trim().toLowerCase()).filter(t => t);
      if (searchTerms.length === 0) return true;
      
      return searchTerms.some(term => {
         const name = (m.memberName || '').toLowerCase();
         const code = (m.memberCode || '').toLowerCase();
         
         const isNumber = /^\d+$/.test(term);
         
         if (isNumber) {
           return code.endsWith(term) || code === term;
         } else {
           return name.includes(term) || code.includes(term);
         }
      });
    })
    .sort((a, b) => {
      const aP = parseCode(a.memberCode);
      const bP = parseCode(b.memberCode);
      if (aP.prefix !== bP.prefix) return aP.prefix.localeCompare(bP.prefix);
      return aP.num - bP.num;
    });

  const getMemberName = (id) => {
    const m = allMembers.find(x => x.id === id);
    return m ? m.memberName : 'Unknown Member';
  };

  const handleSelectAll = () => {
    const newIds = new Set(selectedGiverIds);
    availableGivers.forEach(g => newIds.add(g.id));
    setSelectedGiverIds(Array.from(newIds));
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl flex flex-col max-h-[90vh] overflow-hidden"
          >
            <div className="flex items-center justify-between p-6 border-b border-gray-100 bg-gray-50/50 shrink-0">
              <div>
                <h2 className="text-xl font-bold text-gray-900">{member.memberName}'s Referrals</h2>
                <p className="text-sm text-gray-500 mt-1">Total Received: {referralsReceived.length}</p>
              </div>
              <button onClick={onClose} className="text-gray-400 hover:text-gray-500 transition-colors p-2 hover:bg-gray-100 rounded-full">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="overflow-y-auto p-6 flex-1 bg-gray-50/30 flex flex-col md:flex-row gap-6">

              {/* Left Column: List of received referrals */}
              <div className="flex-1">
                <h3 className="text-sm font-bold text-gray-900 uppercase tracking-wider mb-4 flex items-center">
                  <Handshake className="w-4 h-4 mr-2 text-green-600" />
                  Received From
                </h3>
                {referralsReceived.length === 0 ? (
                  <div className="bg-white rounded-xl p-8 text-center border border-gray-100 shadow-sm">
                    <p className="text-gray-400 italic text-sm">No referrals received yet.</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {referralsReceived.map((ref, idx) => (
                      <div key={idx} className="bg-white p-3 rounded-xl border border-gray-100 shadow-sm flex items-center justify-between">
                        <div className="flex items-center">
                          <div className="w-8 h-8 rounded-full bg-blue-50 text-blue-700 flex items-center justify-center mr-3 font-bold text-xs border border-blue-100">
                            {getMemberName(ref.giverId).charAt(0)}
                          </div>
                          <span className="font-medium text-gray-900 text-sm">{getMemberName(ref.giverId)}</span>
                        </div>
                        <span className="text-[10px] font-semibold uppercase bg-gray-100 text-gray-500 px-2 py-1 rounded">
                          {ref.source}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Right Column: Add Manual Referral */}
              <div className="md:w-80 shrink-0 flex flex-col h-full">
                <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4 flex flex-col h-full max-h-[60vh] md:max-h-[70vh]">
                  <h3 className="text-sm font-bold text-gray-900 uppercase tracking-wider mb-4 flex items-center shrink-0">
                    <UserPlus className="w-4 h-4 mr-2 text-blue-600" />
                    Quick Add Referrals
                  </h3>

                  <div className="relative mb-3 shrink-0">
                    <div className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none">
                      <Search className="h-4 w-4 text-gray-400" />
                    </div>
                    <input
                      type="text"
                      className="block w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-bni-red focus:border-bni-red"
                      placeholder="Search (e.g. 1, 5, 12)..."
                      value={giverSearchQuery}
                      onChange={(e) => setGiverSearchQuery(e.target.value)}
                    />
                  </div>

                  <div className="flex justify-between items-center mb-3 px-1 shrink-0">
                    <span className="text-xs text-gray-500 font-medium">{selectedGiverIds.length} selected</span>
                    <div className="space-x-3">
                       {selectedGiverIds.length > 0 && (
                         <button onClick={() => setSelectedGiverIds([])} className="text-xs text-red-600 hover:text-red-700 font-semibold transition-colors">Clear</button>
                       )}
                       <button onClick={handleSelectAll} className="text-xs text-blue-600 hover:text-blue-700 font-semibold transition-colors">Select All Visible</button>
                    </div>
                  </div>

                  <div className="flex-1 overflow-y-auto mb-4 space-y-1 pr-1 border border-gray-100 rounded-lg p-1 bg-gray-50/50">
                    {availableGivers.map(m => {
                      const isSelected = selectedGiverIds.includes(m.id);
                      return (
                        <button
                          key={m.id}
                          onClick={() => toggleGiver(m.id)}
                          className={`w-full text-left px-3 py-2 text-sm rounded-lg border transition-all flex items-center ${isSelected
                              ? 'bg-green-50 border-green-500 text-green-700 shadow-sm font-medium'
                              : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'
                            }`}
                        >
                          <div className={`w-4 h-4 rounded-full border flex items-center justify-center mr-3 shrink-0 ${isSelected ? 'border-green-500 bg-green-500' : 'border-gray-300 bg-white'}`}>
                            {isSelected && <div className="w-1.5 h-1.5 bg-white rounded-full"></div>}
                          </div>
                          <div className="truncate">
                            <span className="block truncate">{m.memberName}</span>
                            <span className="text-[10px] text-gray-400 font-mono block leading-tight">{m.memberCode}</span>
                          </div>
                        </button>
                      );
                    })}
                    {availableGivers.length === 0 && (
                      <div className="p-4 text-center text-xs text-gray-400 italic">
                        No matching members found
                      </div>
                    )}
                  </div>

                  <div className="shrink-0 pt-2 border-t border-gray-100">
                    <Button
                      className="w-full text-sm"
                      onClick={handleAddReferrals}
                      isLoading={isSubmitting}
                      disabled={selectedGiverIds.length === 0}
                    >
                      <Plus className="w-4 h-4 mr-1.5" />
                      Save {selectedGiverIds.length > 0 ? `(${selectedGiverIds.length})` : ''} Referrals
                    </Button>
                  </div>
                </div>
              </div>

            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
