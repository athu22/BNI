import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Card, CardContent, CardHeader } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Badge } from '../../components/ui/Badge';
import { Skeleton } from '../../components/ui/Skeleton';
import { 
  Search, Upload, Download, Building2,
  UserCheck, Plus, Trash2, Edit, ShieldCheck, Shield, ChevronLeft, ChevronRight,
  UserPlus, AlertCircle, X
} from 'lucide-react';
import { motion } from 'framer-motion';
import { collection, getDocs, doc, deleteDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useToast } from '../../contexts/ToastContext';
import ExcelImportModal from '../../components/ExcelImportModal';
import * as XLSX from 'xlsx';
import MemberFormModal from './MemberFormModal'; 

export default function Members() {
  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  
  // Filters
  const [chapterFilter, setChapterFilter] = useState('');
  const [captainFilter, setCaptainFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [filterMissingNames, setFilterMissingNames] = useState(false);
  
  // Selection
  const [selectedIds, setSelectedIds] = useState([]);
  
  // Modals
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState(null);
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [isDeleteRangeModalOpen, setIsDeleteRangeModalOpen] = useState(false);
  const [isExtraMembersModalOpen, setIsExtraMembersModalOpen] = useState(false);

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;

  const { toast, success, error } = useToast();

  const fetchMembers = useCallback(async () => {
    setLoading(true);
    try {
      const querySnapshot = await getDocs(collection(db, 'members'));
      const membersData = querySnapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      }));
      
      // Dynamic sorting: by prefix alphabetically (e.g. A, S...), then numerical ascending (1, 2, 10...)
      const parseCode = (code) => {
        const match = (code || '').trim().toUpperCase().match(/^([A-Z]+)?(\d+)?(.*)$/);
        return {
          prefix: match?.[1] || '',
          num: match?.[2] ? parseInt(match[2], 10) : 0
        };
      };

      membersData.sort((a, b) => {
        const aCode = a.memberCode || '';
        const bCode = b.memberCode || '';
        
        if (!aCode && !bCode) return 0;
        if (!aCode) return 1;
        if (!bCode) return -1;

        const aP = parseCode(aCode);
        const bP = parseCode(bCode);

        if (aP.prefix !== bP.prefix) {
          return aP.prefix.localeCompare(bP.prefix);
        }

        if (aP.num !== bP.num) {
          return aP.num - bP.num;
        }
        
        return aCode.localeCompare(bCode);
      });
      
      setMembers(membersData);
    } catch (err) {
      console.error("Failed to fetch members", err);
      error("Failed to load members.");
    } finally {
      setLoading(false);
    }
  }, [error]);

  useEffect(() => {
    fetchMembers();
  }, [fetchMembers]);

  // Compute unique chapters for filter dropdown
  const uniqueChapters = useMemo(() => {
    const chapters = new Set(members.map(m => m.chapter).filter(Boolean));
    return Array.from(chapters).sort();
  }, [members]);

  // Compute unnamed extra members count
  const unnamedCount = useMemo(() => {
    return members.filter(m => !m.memberName?.trim()).length;
  }, [members]);

  // Filter and Search Logic
  const filteredMembers = useMemo(() => {
    return members.filter(member => {
      // Search
      const search = searchTerm.toLowerCase();
      const matchesSearch = 
        (member.memberName?.toLowerCase() || '').includes(search) ||
        (member.memberCode?.toLowerCase() || '').includes(search) ||
        (member.chapter?.toLowerCase() || '').includes(search);

      // Filters
      const matchesChapter = chapterFilter ? member.chapter === chapterFilter : true;
      const matchesCaptain = captainFilter ? (captainFilter === 'yes' ? member.isCaptain === true : member.isCaptain === false) : true;
      const matchesStatus = statusFilter ? member.status === statusFilter : true;
      const matchesMissingNames = filterMissingNames ? !member.memberName?.trim() : true;

      return matchesSearch && matchesChapter && matchesCaptain && matchesStatus && matchesMissingNames;
    });
  }, [members, searchTerm, chapterFilter, captainFilter, statusFilter, filterMissingNames]);

  // Pagination Logic
  const totalPages = Math.ceil(filteredMembers.length / itemsPerPage);
  const currentMembers = useMemo(() => {
    const start = (currentPage - 1) * itemsPerPage;
    return filteredMembers.slice(start, start + itemsPerPage);
  }, [filteredMembers, currentPage]);

  // Reset page when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, chapterFilter, captainFilter, statusFilter, filterMissingNames]);

  const handleSelectAll = (e) => {
    if (e.target.checked) {
      setSelectedIds(currentMembers.map(m => m.id));
    } else {
      setSelectedIds([]);
    }
  };

  const toggleSelection = (id) => {
    setSelectedIds(prev => 
      prev.includes(id) ? prev.filter(selectedId => selectedId !== id) : [...prev, id]
    );
  };

  const handleDeleteSelected = async () => {
    if (!window.confirm(`Are you sure you want to delete ${selectedIds.length} member(s)?`)) return;
    
    try {
      const batch = writeBatch(db);
      selectedIds.forEach(id => {
        const ref = doc(db, 'members', id);
        batch.delete(ref);
      });
      await batch.commit();
      success(`Successfully deleted ${selectedIds.length} member(s).`);
      setSelectedIds([]);
      fetchMembers();
    } catch (err) {
      console.error(err);
      error("Failed to delete selected members.");
    }
  };

  const handleExport = () => {
    if (filteredMembers.length === 0) {
      toast("No records to export", "info");
      return;
    }
    
    const exportData = filteredMembers.map((m, index) => ({
      'Sr. No.': index + 1,
      'Member Code': m.memberCode,
      'Member Name': m.memberName,
      'Phone Number': m.phoneNumber || '',
      'Chapter': m.chapter,
      'Captain': m.isCaptain ? 'Yes' : 'No',
      'Status': m.status
    }));

    const worksheet = XLSX.utils.json_to_sheet(exportData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Members");
    XLSX.writeFile(workbook, "BNI_Members_Export.xlsx");
    success("Export downloaded successfully!");
  };

  const toggleStatus = async (id, currentStatus) => {
    try {
      const newStatus = currentStatus === 'Active' ? 'Inactive' : 'Active';
      await updateDoc(doc(db, 'members', id), { status: newStatus, updatedAt: new Date().toISOString() });
      setMembers(members.map(m => m.id === id ? { ...m, status: newStatus } : m));
      success(`Member marked as ${newStatus}`);
    } catch (err) {
      console.error(err);
      error("Failed to update status.");
    }
  };
  
  const toggleCaptain = async (id, currentCaptainStatus) => {
    try {
      const newStatus = !currentCaptainStatus;
      await updateDoc(doc(db, 'members', id), { isCaptain: newStatus, updatedAt: new Date().toISOString() });
      setMembers(members.map(m => m.id === id ? { ...m, isCaptain: newStatus } : m));
      success(newStatus ? 'Member designated as Captain' : 'Captain role removed');
    } catch (err) {
      console.error(err);
      error("Failed to update Captain status.");
    }
  };

  const handleDeleteSingle = async (id) => {
    if (!window.confirm("Are you sure you want to delete this member?")) return;
    try {
      await deleteDoc(doc(db, 'members', id));
      setMembers(members.filter(m => m.id !== id));
      success("Member deleted.");
    } catch (err) {
      console.error(err);
      error("Failed to delete member.");
    }
  };

  const handleAddClick = () => {
    setEditingMember(null);
    setIsFormModalOpen(true);
  };

  const handleEditClick = (member) => {
    setEditingMember(member);
    setIsFormModalOpen(true);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-gray-900">Member List</h1>
          <p className="text-sm text-gray-500">Manage imported members and table allocations.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {selectedIds.length > 0 && (
            <Button variant="outline" className="text-red-600 hover:bg-red-50 hover:text-red-700" onClick={handleDeleteSelected}>
              <Trash2 className="w-4 h-4 mr-2" />
              Delete Selected ({selectedIds.length})
            </Button>
          )}
          <Button variant="outline" className="text-red-600 hover:bg-red-50 hover:text-red-700" onClick={() => setIsDeleteRangeModalOpen(true)}>
            <Trash2 className="w-4 h-4 mr-2" />
            Delete Range
          </Button>
          <Button variant="secondary" onClick={handleExport}>
            <Download className="w-4 h-4 mr-2" />
            Export
          </Button>
          <Button variant="outline" className="border-blue-200 text-blue-700 hover:bg-blue-50" onClick={() => setIsExtraMembersModalOpen(true)}>
            <UserPlus className="w-4 h-4 mr-2" />
            Add Extra Members
          </Button>
          <Button variant="secondary" onClick={() => setIsImportModalOpen(true)}>
            <Upload className="w-4 h-4 mr-2" />
            Import Excel / CSV
          </Button>
          <Button onClick={handleAddClick}>
            <Plus className="w-4 h-4 mr-2" />
            Add Member
          </Button>
        </div>
      </div>

      <Card className="border-0 shadow-xl bg-white/90 backdrop-blur-sm rounded-2xl overflow-hidden">
        <CardHeader className="border-b border-gray-100 pb-4 space-y-4">
          <div className="flex flex-col lg:flex-row gap-4 items-center justify-between">
            <div className="relative w-full max-w-md">
              <Search className="absolute left-3 top-3 h-4 w-4 text-gray-400" />
              <Input
                type="search"
                placeholder="Search code, name, chapter..."
                className="pl-9 w-full bg-gray-50/50"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
            </div>
            
            <div className="flex flex-wrap items-center gap-3 w-full lg:w-auto">
              <select 
                className="h-10 rounded-lg border border-gray-200 bg-gray-50/50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-bni-red text-gray-700 min-w-[140px]"
                value={chapterFilter}
                onChange={(e) => setChapterFilter(e.target.value)}
              >
                <option value="">All Chapters</option>
                {uniqueChapters.map(c => <option key={c} value={c}>{c}</option>)}
              </select>

              <select 
                className="h-10 rounded-lg border border-gray-200 bg-gray-50/50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-bni-red text-gray-700 min-w-[130px]"
                value={captainFilter}
                onChange={(e) => setCaptainFilter(e.target.value)}
              >
                <option value="">All Captains</option>
                <option value="yes">Captain (Yes)</option>
                <option value="no">Captain (No)</option>
              </select>

              <select 
                className="h-10 rounded-lg border border-gray-200 bg-gray-50/50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-bni-red text-gray-700 min-w-[120px]"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="">All Statuses</option>
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
              </select>

              {unnamedCount > 0 && (
                <button
                  type="button"
                  onClick={() => setFilterMissingNames(!filterMissingNames)}
                  className={`h-10 px-3 rounded-lg text-xs font-semibold flex items-center transition-all ${
                    filterMissingNames
                      ? 'bg-amber-500 text-white shadow-sm'
                      : 'bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100'
                  }`}
                  title="Show members who do not have names entered yet"
                >
                  <AlertCircle className="w-3.5 h-3.5 mr-1.5 text-amber-600" />
                  {unnamedCount} Need Name{unnamedCount > 1 ? 's' : ''}
                  {filterMissingNames && <span className="ml-1.5 font-bold">✕</span>}
                </button>
              )}
            </div>
          </div>
        </CardHeader>
        
        <CardContent className="p-0">
          <div className="overflow-x-auto relative">
            <table className="w-full text-sm text-left whitespace-nowrap">
              <thead className="text-xs text-gray-500 uppercase bg-gray-50/80 backdrop-blur-md border-b sticky top-0 z-10">
                <tr>
                  <th className="px-4 py-4 w-12">
                    <input 
                      type="checkbox" 
                      className="rounded border-gray-300 text-bni-red focus:ring-bni-red"
                      checked={currentMembers.length > 0 && selectedIds.length === currentMembers.length}
                      onChange={handleSelectAll}
                    />
                  </th>
                  <th className="px-4 py-4 font-medium">Sr. No.</th>
                  <th className="px-4 py-4 font-medium">Member Code</th>
                  <th className="px-4 py-4 font-medium">Member Name</th>
                  <th className="px-4 py-4 font-medium">Phone No.</th>
                  <th className="px-4 py-4 font-medium">Chapter</th>
                  <th className="px-4 py-4 font-medium text-center">Captain</th>
                  <th className="px-4 py-4 font-medium">Status</th>
                  <th className="px-4 py-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {loading ? (
                  Array.from({ length: 5 }).map((_, i) => (
                    <tr key={i}>
                      <td className="px-4 py-4"><Skeleton className="h-4 w-4" /></td>
                      <td className="px-4 py-4"><Skeleton className="h-4 w-8" /></td>
                      <td className="px-4 py-4"><Skeleton className="h-4 w-20" /></td>
                      <td className="px-4 py-4"><Skeleton className="h-4 w-32" /></td>
                      <td className="px-4 py-4"><Skeleton className="h-4 w-24" /></td>
                      <td className="px-4 py-4"><Skeleton className="h-4 w-24" /></td>
                      <td className="px-4 py-4 text-center"><Skeleton className="h-6 w-16 mx-auto rounded-full" /></td>
                      <td className="px-4 py-4"><Skeleton className="h-5 w-16 rounded-full" /></td>
                      <td className="px-4 py-4"><Skeleton className="h-4 w-12 ml-auto" /></td>
                    </tr>
                  ))
                ) : currentMembers.length === 0 ? (
                  <tr>
                    <td colSpan="8" className="px-6 py-16 text-center">
                      <div className="flex flex-col items-center justify-center">
                        <div className="w-16 h-16 bg-gray-50 rounded-full flex items-center justify-center mb-4 border border-gray-100">
                          <Search className="w-8 h-8 text-gray-400" />
                        </div>
                        <h3 className="text-lg font-medium text-gray-900 mb-1">No members found</h3>
                        <p className="text-gray-500 max-w-sm">
                          Try adjusting your search or filters, or import a new Excel file.
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  currentMembers.map((member, i) => (
                    <motion.tr
                      key={member.id}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: i * 0.03 }}
                      className={`hover:bg-gray-50/50 transition-colors ${selectedIds.includes(member.id) ? 'bg-red-50/30' : ''}`}
                    >
                      <td className="px-4 py-4">
                        <input 
                          type="checkbox" 
                          className="rounded border-gray-300 text-bni-red focus:ring-bni-red"
                          checked={selectedIds.includes(member.id)}
                          onChange={() => toggleSelection(member.id)}
                        />
                      </td>
                      <td className="px-4 py-4 text-gray-500 font-medium">
                         {(currentPage - 1) * itemsPerPage + i + 1}
                      </td>
                      <td className="px-4 py-4">
                        <span className="font-mono font-medium text-gray-600 bg-gray-100 px-2 py-1 rounded">{member.memberCode}</span>
                      </td>
                      <td className="px-4 py-4">
                        {member.memberName?.trim() ? (
                          <div className="flex items-center space-x-2 group">
                            <span className="font-semibold text-gray-900">{member.memberName}</span>
                            <button
                              onClick={() => handleEditClick(member)}
                              className="text-gray-400 hover:text-bni-red opacity-0 group-hover:opacity-100 transition-opacity"
                              title="Edit Name"
                            >
                              <Edit className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => handleEditClick(member)}
                            className="inline-flex items-center text-xs font-bold px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-300 hover:bg-amber-100 transition-all shadow-2xs hover:scale-105"
                            title="Click to enter name for this member"
                          >
                            <Plus className="w-3.5 h-3.5 mr-1 text-amber-600" />
                            Enter Name (नाव टाका)
                          </button>
                        )}
                      </td>
                      <td className="px-4 py-4 text-gray-600 font-mono text-xs">
                        {member.phoneNumber || '-'}
                      </td>
                      <td className="px-4 py-4">
                        <div className="flex items-center text-gray-700">
                          <Building2 className="w-4 h-4 mr-2 text-gray-400 shrink-0" />
                          <span className="font-medium">{member.chapter}</span>
                        </div>
                      </td>
                      <td className="px-4 py-4 text-center">
                        {member.isCaptain ? (
                          <div className="inline-flex items-center px-2 py-1 rounded-full bg-blue-50 text-blue-700 text-xs font-bold border border-blue-100 shadow-sm mx-auto">
                            <ShieldCheck className="w-3.5 h-3.5 mr-1" />
                            YES
                          </div>
                        ) : (
                          <span className="text-gray-400 text-xs font-medium">NO</span>
                        )}
                      </td>
                      <td className="px-4 py-4">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <Badge variant={member.status === 'Active' ? 'success' : 'default'}>
                            {member.status || 'Active'}
                          </Badge>
                          {member.attendance === 'Present' && (
                            <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-green-100 text-green-800 border border-green-200">
                              Present
                            </span>
                          )}
                          {member.attendance === 'Absent' && (
                            <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-100 text-red-800 border border-red-200">
                              Absent
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-4 text-right">
                        <div className="flex items-center justify-end space-x-1 sm:space-x-2">
                          <button 
                            title={member.isCaptain ? "Remove Captain" : "Make Captain"}
                            onClick={() => toggleCaptain(member.id, member.isCaptain)}
                            className={`p-1.5 rounded-md transition-colors ${member.isCaptain ? 'text-blue-600 hover:bg-blue-50' : 'text-gray-400 hover:text-blue-600 hover:bg-blue-50'}`}
                          >
                            <Shield className="w-4 h-4" />
                          </button>
                          <button 
                            title="Edit"
                            onClick={() => handleEditClick(member)}
                            className="p-1.5 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded-md transition-colors"
                          >
                            <Edit className="w-4 h-4" />
                          </button>
                          <button 
                            title={member.status === 'Active' ? 'Deactivate' : 'Activate'}
                            onClick={() => toggleStatus(member.id, member.status)}
                            className="p-1.5 text-gray-400 hover:text-amber-600 hover:bg-amber-50 rounded-md transition-colors"
                          >
                            <UserCheck className="w-4 h-4" />
                          </button>
                          <button 
                            title="Delete"
                            onClick={() => handleDeleteSingle(member.id)}
                            className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </motion.tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          
          {/* Pagination Controls */}
          {!loading && totalPages > 1 && (
            <div className="px-6 py-4 border-t border-gray-100 flex items-center justify-between bg-gray-50/50">
              <div className="text-sm text-gray-500">
                Showing <span className="font-medium text-gray-900">{((currentPage - 1) * itemsPerPage) + 1}</span> to <span className="font-medium text-gray-900">{Math.min(currentPage * itemsPerPage, filteredMembers.length)}</span> of <span className="font-medium text-gray-900">{filteredMembers.length}</span> results
              </div>
              <div className="flex items-center space-x-2">
                <Button 
                  variant="outline" 
                  size="sm" 
                  disabled={currentPage === 1}
                  onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
                  className="px-2"
                >
                  <ChevronLeft className="w-4 h-4" />
                </Button>
                <div className="text-sm font-medium px-2 text-gray-700">
                  {currentPage} / {totalPages}
                </div>
                <Button 
                  variant="outline" 
                  size="sm" 
                  disabled={currentPage === totalPages}
                  onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
                  className="px-2"
                >
                  <ChevronRight className="w-4 h-4" />
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {isImportModalOpen && (
        <ExcelImportModal 
          isOpen={isImportModalOpen} 
          onClose={() => setIsImportModalOpen(false)} 
          onSuccess={() => {
            setIsImportModalOpen(false);
            fetchMembers();
          }}
        />
      )}
      
      {isFormModalOpen && (
        <MemberFormModal
          isOpen={isFormModalOpen}
          onClose={() => setIsFormModalOpen(false)}
          member={editingMember}
          onSuccess={() => {
            setIsFormModalOpen(false);
            fetchMembers();
          }}
        />
      )}
      
      {isDeleteRangeModalOpen && (
        <DeleteRangeModal 
          isOpen={isDeleteRangeModalOpen}
          onClose={() => setIsDeleteRangeModalOpen(false)}
          members={members}
          onSuccess={() => {
            setIsDeleteRangeModalOpen(false);
            fetchMembers();
          }}
        />
      )}

      {isExtraMembersModalOpen && (
        <AddExtraMembersModal
          isOpen={isExtraMembersModalOpen}
          onClose={() => setIsExtraMembersModalOpen(false)}
          members={members}
          onSuccess={() => {
            setIsExtraMembersModalOpen(false);
            fetchMembers();
          }}
        />
      )}
    </div>
  );
}

function DeleteRangeModal({ onClose, members, onSuccess }) {
  const [startCode, setStartCode] = useState('');
  const [endCode, setEndCode] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);
  const { success, error } = useToast();

  const handleDelete = async () => {
    const startStr = startCode.trim().toUpperCase();
    const endStr = endCode.trim().toUpperCase();
    
    if (!startStr || !endStr) {
      error("Please enter both start and end codes.");
      return;
    }

    const parseCode = (code) => {
      const match = code.match(/^([a-zA-Z]+)?(\d+)$/);
      if (!match) return null;
      return { prefix: match[1] || '', num: parseInt(match[2], 10) };
    };

    const sParsed = parseCode(startStr);
    const eParsed = parseCode(endStr);

    if (!sParsed || !eParsed) {
      error("Invalid code format. Example: N1 to N100");
      return;
    }
    
    if (sParsed.prefix !== eParsed.prefix) {
      error("Start and end codes must have the same prefix (e.g. N1 to N100)");
      return;
    }
    
    if (sParsed.num > eParsed.num) {
      error("Start number must be less than or equal to end number");
      return;
    }

    const membersToDelete = members.filter(m => {
       const mParsed = parseCode(m.memberCode?.toUpperCase() || '');
       if (!mParsed) return false;
       if (mParsed.prefix !== sParsed.prefix) return false;
       return mParsed.num >= sParsed.num && mParsed.num <= eParsed.num;
    });

    if (membersToDelete.length === 0) {
      error("No members found in this range.");
      return;
    }

    if (!window.confirm(`Are you sure you want to delete ${membersToDelete.length} members from ${startStr} to ${endStr}?`)) {
      return;
    }

    setIsDeleting(true);
    try {
      const chunkSize = 400;
      for (let i = 0; i < membersToDelete.length; i += chunkSize) {
        const chunk = membersToDelete.slice(i, i + chunkSize);
        const batch = writeBatch(db);
        chunk.forEach(m => {
          batch.delete(doc(db, 'members', m.id));
        });
        await batch.commit();
      }
      success(`Successfully deleted ${membersToDelete.length} members.`);
      onSuccess();
    } catch (err) {
       console.error(err);
       error("Failed to delete members by range.");
    } finally {
       setIsDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 20 }}
        className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden"
      >
        <div className="p-6 border-b border-gray-100">
          <h2 className="text-xl font-bold text-gray-900">Delete Members by Range</h2>
          <p className="text-sm text-gray-500 mt-1">Easily delete a sequence of members (e.g. N1 to N100)</p>
        </div>
        <div className="p-6 space-y-4">
          <div className="flex gap-4">
            <div className="flex-1">
              <label className="block text-sm font-medium text-gray-700 mb-1">From Code</label>
              <Input 
                placeholder="e.g. N1" 
                value={startCode} 
                onChange={e => setStartCode(e.target.value)} 
              />
            </div>
            <div className="flex-1">
              <label className="block text-sm font-medium text-gray-700 mb-1">To Code</label>
              <Input 
                placeholder="e.g. N100" 
                value={endCode} 
                onChange={e => setEndCode(e.target.value)} 
              />
            </div>
          </div>
          <div className="flex justify-end gap-3 mt-6">
            <Button variant="secondary" onClick={onClose} disabled={isDeleting}>Cancel</Button>
            <Button className="bg-red-600 hover:bg-red-700 text-white" onClick={handleDelete} disabled={isDeleting}>
              {isDeleting ? "Deleting..." : "Delete Range"}
            </Button>
          </div>
        </div>
      </motion.div>
    </div>
  );
}

function AddExtraMembersModal({ isOpen, onClose, members, onSuccess }) {
  const [chapters, setChapters] = useState([]);
  const [selectedChapter, setSelectedChapter] = useState('');
  const [customChapter, setCustomChapter] = useState('');
  const [customPrefix, setCustomPrefix] = useState('');
  const [count, setCount] = useState(5);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { success, error } = useToast();

  useEffect(() => {
    if (!isOpen) return;
    async function loadChapters() {
      try {
        const snap = await getDocs(collection(db, 'chapters'));
        const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        list.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        setChapters(list);
        if (list.length > 0) {
          setSelectedChapter(list[0].name);
        } else {
          setSelectedChapter('custom');
        }
      } catch (err) {
        console.error("Failed to load chapters in extra modal", err);
      }
    }
    loadChapters();
  }, [isOpen]);

  const getActiveChapterAndPrefix = () => {
    if (selectedChapter === 'custom') {
      const p = (customPrefix.trim() || customChapter.trim().charAt(0) || 'S').toUpperCase();
      return { chapterName: customChapter.trim() || 'Custom Chapter', prefix: p };
    }
    const found = chapters.find(c => c.name === selectedChapter);
    if (found) {
      return {
        chapterName: found.name,
        prefix: (found.prefix || found.name.charAt(0)).toUpperCase()
      };
    }
    return { chapterName: selectedChapter || 'General', prefix: (selectedChapter.charAt(0) || 'S').toUpperCase() };
  };

  const { chapterName, prefix } = getActiveChapterAndPrefix();

  const maxExistingNum = useMemo(() => {
    let max = 0;
    members.forEach(m => {
      const code = (m.memberCode || '').trim().toUpperCase();
      if (code.startsWith(prefix)) {
        const num = parseInt(code.substring(prefix.length), 10);
        if (!isNaN(num) && num > max) max = num;
      }
    });
    return max;
  }, [members, prefix]);

  const previewCodes = useMemo(() => {
    const list = [];
    const numCount = Math.min(Math.max(1, parseInt(count, 10) || 1), 100);
    for (let i = 1; i <= numCount; i++) {
      list.push(`${prefix}${maxExistingNum + i}`);
    }
    return list;
  }, [prefix, maxExistingNum, count]);

  const handleCreate = async () => {
    const numCount = Math.min(Math.max(1, parseInt(count, 10) || 1), 100);
    if (numCount < 1) {
      error("Please enter a valid number of members.");
      return;
    }

    setIsSubmitting(true);
    try {
      const batch = writeBatch(db);
      for (let i = 1; i <= numCount; i++) {
        const code = `${prefix}${maxExistingNum + i}`;
        const newRef = doc(collection(db, 'members'));
        batch.set(newRef, {
          memberCode: code,
          memberName: '', // Blank name so admin can enter it later!
          chapter: chapterName,
          status: 'Active',
          isCaptain: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        });
      }
      await batch.commit();
      success(`Added ${numCount} extra members (${previewCodes[0]} to ${previewCodes[previewCodes.length - 1]}). You can enter names anytime.`);
      onSuccess();
    } catch (err) {
      console.error(err);
      error("Failed to add extra members.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 20 }}
        className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden"
      >
        <div className="p-6 border-b border-gray-100 flex items-center justify-between bg-gray-50/50">
          <div className="flex items-center space-x-2">
            <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-600 flex items-center justify-center">
              <UserPlus className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-gray-900">Add Extra Members (एक्स्ट्रा मेंबर्स)</h2>
              <p className="text-xs text-gray-500">Names can be entered later anytime</p>
            </div>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-500">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Select Chapter</label>
            <select
              value={selectedChapter}
              onChange={(e) => setSelectedChapter(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white focus:ring-bni-red focus:border-bni-red font-medium text-gray-800"
            >
              {chapters.map(c => (
                <option key={c.id} value={c.name}>
                  {c.name} (Prefix: {c.prefix} ➔ {c.prefix}1, {c.prefix}2...)
                </option>
              ))}
              <option value="custom">Other / Custom Chapter</option>
            </select>
          </div>

          {selectedChapter === 'custom' && (
            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2">
                <label className="block text-xs font-medium text-gray-600 mb-1">Chapter Name</label>
                <Input
                  placeholder="e.g. Sunrise"
                  value={customChapter}
                  onChange={e => setCustomChapter(e.target.value)}
                  className="text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Prefix</label>
                <Input
                  placeholder="e.g. S"
                  value={customPrefix}
                  onChange={e => setCustomPrefix(e.target.value.toUpperCase())}
                  className="text-sm font-mono uppercase font-bold"
                  maxLength={3}
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">How many extra members to add?</label>
            <div className="flex items-center space-x-2">
              {[1, 3, 5, 10, 20].map(n => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setCount(n)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                    count === n
                      ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                      : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                  }`}
                >
                  +{n}
                </button>
              ))}
              <Input
                type="number"
                min={1}
                max={100}
                value={count}
                onChange={e => setCount(Math.max(1, parseInt(e.target.value, 10) || 1))}
                className="w-20 text-center font-bold"
              />
            </div>
          </div>

          {/* Generated Codes Preview */}
          <div className="bg-gray-50 rounded-xl p-3.5 border border-gray-200 space-y-1.5">
            <div className="text-xs font-semibold text-gray-600 flex items-center justify-between">
              <span>Will generate {previewCodes.length} member codes:</span>
              <span className="font-mono text-blue-600 font-bold">
                {previewCodes[0]} ... {previewCodes[previewCodes.length - 1]}
              </span>
            </div>
            <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto pt-1">
              {previewCodes.map(c => (
                <span key={c} className="px-2 py-0.5 bg-white border border-gray-200 rounded text-xs font-mono font-bold text-gray-800">
                  {c}
                </span>
              ))}
            </div>
            <p className="text-[11px] text-gray-500 pt-1">
              💡 Members will be created with their unique code. You can enter their full name later anytime by clicking &quot;Enter Name&quot; in the table.
            </p>
          </div>

          <div className="flex justify-end gap-3 pt-3 border-t border-gray-100">
            <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>Cancel</Button>
            <Button 
              className="bg-blue-600 hover:bg-blue-700 text-white" 
              onClick={handleCreate} 
              isLoading={isSubmitting}
            >
              Add {previewCodes.length} Extra Members
            </Button>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
