import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { Card, CardContent, CardHeader } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Skeleton } from '../../components/ui/Skeleton';
import {
  LogOut, Search, CheckCircle2, XCircle, Users, UserCheck, UserX, Building2, RefreshCw, RotateCcw
} from 'lucide-react';
import { collection, getDocs, doc, updateDoc, writeBatch, deleteField, onSnapshot } from 'firebase/firestore';
import { db } from '../../lib/firebase';

export default function AttendanceDashboard() {
  const { currentUser, logout } = useAuth();
  const { success, error } = useToast();

  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [chapterFilter, setChapterFilter] = useState('');
  const [attendanceFilter, setAttendanceFilter] = useState('');
  const [updatingId, setUpdatingId] = useState(null);
  const [bulkUpdating, setBulkUpdating] = useState(false);

  const sortMembersList = (data) => {
    const parseCode = (code) => {
      const match = (code || '').trim().toUpperCase().match(/^([A-Z]+)?(\d+)?(.*)$/);
      return {
        prefix: match?.[1] || '',
        num: match?.[2] ? parseInt(match[2], 10) : 0
      };
    };

    return data.sort((a, b) => {
      const aCode = a.memberCode || '';
      const bCode = b.memberCode || '';
      if (!aCode && !bCode) return 0;
      if (!aCode) return 1;
      if (!bCode) return -1;
      const aP = parseCode(aCode);
      const bP = parseCode(bCode);
      if (aP.prefix !== bP.prefix) return aP.prefix.localeCompare(bP.prefix);
      if (aP.num !== bP.num) return aP.num - bP.num;
      return aCode.localeCompare(bCode);
    });
  };

  const fetchMembers = useCallback(async () => {
    setLoading(true);
    try {
      const snap = await getDocs(collection(db, 'members'));
      const data = sortMembersList(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      setMembers(data);
    } catch (err) {
      console.error('Failed to fetch members:', err);
      error('Failed to load members.');
    } finally {
      setLoading(false);
    }
  }, [error]);

  useEffect(() => {
    setLoading(true);
    const unsubscribe = onSnapshot(
      collection(db, 'members'),
      (snap) => {
        const data = sortMembersList(snap.docs.map(d => ({ id: d.id, ...d.data() })));
        setMembers(data);
        setLoading(false);
      },
      (err) => {
        console.error('Realtime attendance listener error:', err);
        // Fallback to one-time fetch if listener fails
        fetchMembers();
      }
    );
    return () => unsubscribe();
  }, [fetchMembers]);

  const activeMembers = useMemo(
    () => members.filter(m => m.status !== 'Inactive'),
    [members]
  );

  const uniqueChapters = useMemo(() => {
    const set = new Set(activeMembers.map(m => m.chapter).filter(Boolean));
    return Array.from(set).sort();
  }, [activeMembers]);

  const stats = useMemo(() => {
    let present = 0;
    let absent = 0;
    let unmarked = 0;
    activeMembers.forEach(m => {
      if (m.attendance === 'Present') present++;
      else if (m.attendance === 'Absent') absent++;
      else unmarked++;
    });
    return { total: activeMembers.length, present, absent, unmarked };
  }, [activeMembers]);

  const filteredMembers = useMemo(() => {
    const search = searchTerm.trim().toLowerCase();
    return activeMembers.filter(m => {
      const matchesSearch =
        !search ||
        (m.memberName || '').toLowerCase().includes(search) ||
        (m.memberCode || '').toLowerCase().includes(search) ||
        (m.chapter || '').toLowerCase().includes(search) ||
        (m.phoneNumber || '').toLowerCase().includes(search);

      const matchesChapter = chapterFilter ? m.chapter === chapterFilter : true;

      const matchesAttendance =
        attendanceFilter === 'Present'
          ? m.attendance === 'Present'
          : attendanceFilter === 'Absent'
            ? m.attendance === 'Absent'
            : attendanceFilter === 'Unmarked'
              ? !m.attendance
              : true;

      return matchesSearch && matchesChapter && matchesAttendance;
    });
  }, [activeMembers, searchTerm, chapterFilter, attendanceFilter]);

  const handleMarkAttendance = async (member, status) => {
    const previous = member.attendance;
    setUpdatingId(member.id);

    // Optimistic update
    setMembers(prev =>
      prev.map(m => (m.id === member.id ? { ...m, attendance: status } : m))
    );

    try {
      await updateDoc(doc(db, 'members', member.id), {
        attendance: status,
        attendanceUpdatedAt: new Date().toISOString()
      });
    } catch (err) {
      console.error('Failed to update attendance:', err);
      // Revert on failure
      setMembers(prev =>
        prev.map(m => (m.id === member.id ? { ...m, attendance: previous } : m))
      );
      error('Failed to save attendance.');
    } finally {
      setUpdatingId(null);
    }
  };

  const handleBulkMark = async (status) => {
    if (filteredMembers.length === 0) return;
    const label = status === 'Present' ? 'Present' : 'Absent';
    if (!window.confirm(`Mark all ${filteredMembers.length} visible member(s) as ${label}?`)) {
      return;
    }

    setBulkUpdating(true);
    try {
      const targetIds = new Set(filteredMembers.map(m => m.id));
      const chunkSize = 400;
      const now = new Date().toISOString();

      for (let i = 0; i < filteredMembers.length; i += chunkSize) {
        const chunk = filteredMembers.slice(i, i + chunkSize);
        const batch = writeBatch(db);
        chunk.forEach(m => {
          batch.update(doc(db, 'members', m.id), {
            attendance: status,
            attendanceUpdatedAt: now
          });
        });
        await batch.commit();
      }

      setMembers(prev =>
        prev.map(m => (targetIds.has(m.id) ? { ...m, attendance: status } : m))
      );
      success(`Marked ${filteredMembers.length} member(s) as ${label}.`);
    } catch (err) {
      console.error('Bulk attendance update failed:', err);
      error('Failed to update attendance.');
    } finally {
      setBulkUpdating(false);
    }
  };

  const handleClearAllMarks = async () => {
    const markedVisible = filteredMembers.filter(m => m.attendance);
    if (markedVisible.length === 0) {
      error('No attendance marks to remove.');
      return;
    }
    if (!window.confirm(`Remove Present/Absent marks for ${markedVisible.length} member(s)?`)) {
      return;
    }

    setBulkUpdating(true);
    try {
      const targetIds = new Set(markedVisible.map(m => m.id));
      const chunkSize = 400;

      for (let i = 0; i < markedVisible.length; i += chunkSize) {
        const chunk = markedVisible.slice(i, i + chunkSize);
        const batch = writeBatch(db);
        chunk.forEach(m => {
          batch.update(doc(db, 'members', m.id), {
            attendance: deleteField(),
            attendanceUpdatedAt: deleteField()
          });
        });
        await batch.commit();
      }

      setMembers(prev =>
        prev.map(m => {
          if (!targetIds.has(m.id)) return m;
          const copy = { ...m };
          delete copy.attendance;
          delete copy.attendanceUpdatedAt;
          return copy;
        })
      );
      success(`Cleared attendance marks for ${markedVisible.length} member(s).`);
    } catch (err) {
      console.error('Failed to clear attendance marks:', err);
      error('Failed to clear attendance marks.');
    } finally {
      setBulkUpdating(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      {/* Header */}
      <header className="bg-white shadow-sm border-b border-gray-200 sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between h-16 items-center">
            <div className="flex items-center">
              <div className="w-8 h-8 bg-bni-red rounded flex items-center justify-center mr-3">
                <span className="text-white font-bold text-xs">BNI</span>
              </div>
              <div>
                <span className="text-lg font-bold text-gray-900 block leading-tight">Attendance Portal</span>
                <span className="text-[11px] text-gray-500 hidden sm:block">Mark Present / Absent for Meeting Rounds</span>
              </div>
            </div>
            <div className="flex items-center space-x-3">
              <span className="text-sm text-gray-700 font-medium hidden sm:block">
                {currentUser?.username}
              </span>
              <Button variant="outline" size="sm" onClick={fetchMembers} title="Refresh">
                <RefreshCw className="w-4 h-4 sm:mr-1.5" />
                <span className="hidden sm:inline">Refresh</span>
              </Button>
              <Button variant="outline" size="sm" onClick={() => logout()} className="text-red-600 border-red-200 hover:bg-red-50">
                <LogOut className="w-4 h-4 sm:mr-1.5" />
                <span className="hidden sm:inline">Sign Out</span>
              </Button>
            </div>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 w-full space-y-6">
        {/* Stats Cards */}
        <div className="grid grid-cols-3 gap-3 sm:gap-6">
          <Card className="border-gray-200 shadow-sm">
            <CardContent className="p-4 sm:p-5 flex items-center justify-between">
              <div>
                <p className="text-xs sm:text-sm font-medium text-gray-500">Total Members</p>
                <p className="text-2xl sm:text-3xl font-bold text-gray-900 mt-1">{stats.total}</p>
              </div>
              <div className="p-2.5 sm:p-3 bg-gray-100 rounded-xl hidden sm:block">
                <Users className="w-6 h-6 text-gray-600" />
              </div>
            </CardContent>
          </Card>

          <Card className="border-green-200 bg-green-50/40 shadow-sm">
            <CardContent className="p-4 sm:p-5 flex items-center justify-between">
              <div>
                <p className="text-xs sm:text-sm font-semibold text-green-700">Present</p>
                <p className="text-2xl sm:text-3xl font-bold text-green-700 mt-1">{stats.present}</p>
              </div>
              <div className="p-2.5 sm:p-3 bg-green-100 rounded-xl hidden sm:block">
                <UserCheck className="w-6 h-6 text-green-600" />
              </div>
            </CardContent>
          </Card>

          <Card className="border-red-200 bg-red-50/40 shadow-sm">
            <CardContent className="p-4 sm:p-5 flex items-center justify-between">
              <div>
                <p className="text-xs sm:text-sm font-semibold text-red-700">Absent</p>
                <p className="text-2xl sm:text-3xl font-bold text-red-700 mt-1">{stats.absent}</p>
              </div>
              <div className="p-2.5 sm:p-3 bg-red-100 rounded-xl hidden sm:block">
                <UserX className="w-6 h-6 text-red-600" />
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Filter & Bulk Action Card */}
        <Card className="border-0 shadow-md rounded-2xl overflow-hidden bg-white">
          <CardHeader className="border-b border-gray-100 p-4 sm:p-5 space-y-4">
            <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
              <div className="relative w-full lg:max-w-sm">
                <Search className="absolute left-3 top-3 h-4 w-4 text-gray-400" />
                <Input
                  type="search"
                  placeholder="Search code (S1, A1), name, mobile..."
                  className="pl-9 w-full bg-gray-50/50"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <select
                  className="h-10 rounded-lg border border-gray-200 bg-gray-50/50 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-bni-red text-gray-700"
                  value={chapterFilter}
                  onChange={(e) => setChapterFilter(e.target.value)}
                >
                  <option value="">All Chapters</option>
                  {uniqueChapters.map(c => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>

                <select
                  className="h-10 rounded-lg border border-gray-200 bg-gray-50/50 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-bni-red text-gray-700"
                  value={attendanceFilter}
                  onChange={(e) => setAttendanceFilter(e.target.value)}
                >
                  <option value="">All Attendance</option>
                  <option value="Present">Present Only</option>
                  <option value="Absent">Absent Only</option>
                  <option value="Unmarked">Not Marked</option>
                </select>

                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleBulkMark('Present')}
                  disabled={bulkUpdating || filteredMembers.length === 0}
                  className="border-green-300 text-green-700 hover:bg-green-50 h-10"
                >
                  <CheckCircle2 className="w-4 h-4 mr-1.5" />
                  All Present
                </Button>

                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleBulkMark('Absent')}
                  disabled={bulkUpdating || filteredMembers.length === 0}
                  className="border-red-300 text-red-700 hover:bg-red-50 h-10"
                >
                  <XCircle className="w-4 h-4 mr-1.5" />
                  All Absent
                </Button>

                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleClearAllMarks}
                  disabled={bulkUpdating || filteredMembers.every(m => !m.attendance)}
                  className="border-gray-300 text-gray-700 hover:bg-gray-100 h-10"
                  title="Remove all Present/Absent marks"
                >
                  <RotateCcw className="w-4 h-4 mr-1.5" />
                  Clear All Marks
                </Button>
              </div>
            </div>
          </CardHeader>

          <CardContent className="p-0">
            {loading ? (
              <div className="p-6 space-y-3">
                {Array.from({ length: 6 }).map((_, i) => (
                  <Skeleton key={i} className="h-14 w-full rounded-xl" />
                ))}
              </div>
            ) : filteredMembers.length === 0 ? (
              <div className="p-12 text-center text-gray-500">
                No members match your search or filter.
              </div>
            ) : (
              <div className="divide-y divide-gray-100">
                {filteredMembers.map((member) => {
                  const isPresent = member.attendance === 'Present';
                  const isAbsent = member.attendance === 'Absent';
                  const isBusy = updatingId === member.id;

                  return (
                    <div
                      key={member.id}
                      className={`px-4 sm:px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                        isPresent
                          ? 'bg-green-50/30'
                          : isAbsent
                            ? 'bg-red-50/20'
                            : 'hover:bg-gray-50/60'
                      }`}
                    >
                      <div className="flex items-center space-x-3 min-w-0">
                        <span className="font-mono font-bold text-sm text-gray-800 bg-gray-100 px-2.5 py-1 rounded-lg shrink-0 min-w-[3.2rem] text-center">
                          {member.memberCode || '-'}
                        </span>
                        <div className="min-w-0">
                          <div className="font-semibold text-gray-900 truncate">
                            {member.memberName?.trim() || <span className="text-gray-400 italic">Unnamed Member</span>}
                          </div>
                          <div className="text-xs text-gray-500 flex items-center gap-2 mt-0.5 flex-wrap">
                            <span className="inline-flex items-center">
                              <Building2 className="w-3 h-3 mr-1 text-gray-400" />
                              {member.chapter || 'No Chapter'}
                            </span>
                            {member.phoneNumber && (
                              <>
                                <span>•</span>
                                <span className="font-mono">{member.phoneNumber}</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleMarkAttendance(member, 'Present')}
                          className={`flex-1 sm:flex-initial px-4 py-2 rounded-xl text-sm font-bold flex items-center justify-center transition-all border cursor-pointer ${
                            isPresent
                              ? 'bg-green-600 text-white border-green-600 shadow-sm'
                              : 'bg-white text-gray-600 border-gray-200 hover:border-green-400 hover:text-green-700 hover:bg-green-50'
                          }`}
                        >
                          <CheckCircle2 className="w-4 h-4 mr-1.5" />
                          Present
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleMarkAttendance(member, 'Absent')}
                          className={`flex-1 sm:flex-initial px-4 py-2 rounded-xl text-sm font-bold flex items-center justify-center transition-all border cursor-pointer ${
                            isAbsent
                              ? 'bg-red-600 text-white border-red-600 shadow-sm'
                              : 'bg-white text-gray-600 border-gray-200 hover:border-red-400 hover:text-red-700 hover:bg-red-50'
                          }`}
                        >
                          <XCircle className="w-4 h-4 mr-1.5" />
                          Absent
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
