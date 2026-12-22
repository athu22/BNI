/**
 * BNI Conclave Shuffling Algorithm (Zero-Repeat-Meeting + Configurable Table Size & Chapter Quotas)
 *
 * Priority Order:
 * 1. Hard Table Capacity (never exceed tableCapacity).
 * 2. ZERO Repeat Meetings (a participant must NEVER sit with someone they already sat with in any previous round).
 * 3. No Repeat Table Visits (a participant should not visit a table they already visited).
 * 4. Chapter Quotas & Balanced Table Sizes.
 */

function shuffleArray(array) {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function generateRoundAssignments(tables, activeMembers, previousRounds, options = {}) {
  if (tables.length === 0) throw new Error("No tables exist. Please create tables first.");
  if (activeMembers.length === 0) throw new Error("No active members to assign.");

  const MAX_TABLE_SIZE = parseInt(options.tableCapacity, 10) || 6;
  const totalMembers = activeMembers.length;
  const neededTablesCount = Math.ceil(totalMembers / MAX_TABLE_SIZE);

  if (neededTablesCount > tables.length) {
    throw new Error(
      `Not enough tables! You have ${totalMembers} members, which requires at least ${neededTablesCount} tables for ${MAX_TABLE_SIZE} members per table. Please create more tables.`
    );
  }

  // Target balanced sizes so all tables have ~totalMembers / neededTablesCount people
  const baseSize = Math.floor(totalMembers / neededTablesCount);
  const extraCount = totalMembers % neededTablesCount;
  const activeTables = tables.slice(0, neededTablesCount).map((t, idx) => ({
    ...t,
    _maxCapacity: MAX_TABLE_SIZE,
    _targetSize: idx < extraCount ? baseSize + 1 : baseSize
  }));

  // 1. Identify Captains (Fixed) and Floating Participants
  const captainIds = new Set(activeTables.map(t => t.captainMemberId).filter(Boolean));
  const participants = activeMembers.filter(m => !captainIds.has(m.id));
  const participantIds = participants.map(p => p.id);

  const memberById = {};
  activeMembers.forEach(m => { memberById[m.id] = m; });

  const getCategory = (id) => {
    const m = memberById[id];
    const code = m?.memberCode?.trim().toUpperCase() || '';
    const match = code.match(/^([A-Z]+)/);
    if (match) return match[1];
    if (m?.chapter && m.chapter !== 'No Chapter') {
      return m.chapter.trim().charAt(0).toUpperCase();
    }
    return 'OTHER';
  };

  const allCategories = Array.from(new Set(activeMembers.map(m => getCategory(m.id))));

  const chapterQuotas = {};
  if (options.chapterQuotas) {
    Object.entries(options.chapterQuotas).forEach(([k, v]) => {
      if (k && v !== undefined && !isNaN(parseInt(v, 10))) {
        chapterQuotas[k.trim().toUpperCase()] = parseInt(v, 10);
      }
    });
  }

  const maxAllowedPerCategory = {};
  allCategories.forEach(cat => {
    if (chapterQuotas[cat] !== undefined && chapterQuotas[cat] > 0) {
      maxAllowedPerCategory[cat] = chapterQuotas[cat];
    } else {
      const totalInCat = activeMembers.filter(m => getCategory(m.id) === cat).length;
      maxAllowedPerCategory[cat] = Math.max(1, Math.ceil(totalInCat / neededTablesCount));
    }
  });

  // 2. Build History Sets
  const visitedTables = {};
  const metWith = {};
  activeMembers.forEach(m => {
    visitedTables[m.id] = new Set();
    metWith[m.id] = new Set();
  });

  previousRounds.forEach(round => {
    const allocations = round.allocations || {};
    for (const [tableId, memberIds] of Object.entries(allocations)) {
      memberIds.forEach(id => {
        if (visitedTables[id]) visitedTables[id].add(tableId);
        memberIds.forEach(otherId => {
          if (id !== otherId && metWith[id]) {
            metWith[id].add(otherId);
          }
        });
      });

      const table = tables.find(t => t.id === tableId);
      if (table && table.captainMemberId) {
        const capId = table.captainMemberId;
        memberIds.forEach(id => {
          if (id !== capId && metWith[id]) metWith[id].add(capId);
          if (id !== capId && metWith[capId]) metWith[capId].add(id);
        });
      }
    }
  });

  // Penalty weights: ZERO repeat meetings is #1 priority
  const W_MET_WITH = 10000000;
  const W_VISITED_TABLE = 100000;
  const W_QUOTA_EXCEED = 5000;
  const W_CAT_BALANCE = 100;

  // Score a single table's penalty
  const scoreTable = (table, assignedIds) => {
    let p = 0;
    const allAtTable = table.captainMemberId ? [table.captainMemberId, ...assignedIds] : assignedIds;

    // Pairwise repeat-meeting check
    for (let i = 0; i < allAtTable.length; i++) {
      const a = allAtTable[i];
      for (let j = i + 1; j < allAtTable.length; j++) {
        if (metWith[a]?.has(allAtTable[j])) {
          p += W_MET_WITH;
        }
      }
    }

    // Visited table & category counts
    const catCounts = {};
    for (const id of assignedIds) {
      if (visitedTables[id]?.has(table.id)) {
        p += W_VISITED_TABLE;
      }
      const cat = getCategory(id);
      catCounts[cat] = (catCounts[cat] || 0) + 1;
    }
    if (table.captainMemberId) {
      const capCat = getCategory(table.captainMemberId);
      catCounts[capCat] = (catCounts[capCat] || 0) + 1;
    }

    for (const [cat, count] of Object.entries(catCounts)) {
      const maxAllowed = maxAllowedPerCategory[cat];
      if (maxAllowed !== undefined && count > maxAllowed) {
        p += W_QUOTA_EXCEED * (count - maxAllowed);
      }
      p += count * count * W_CAT_BALANCE;
    }

    return p;
  };

  // Incremental penalty of adding `pid` to `table` given `assignedIds`
  const incrementalPenalty = (pid, table, assignedIds) => {
    let p = 0;
    if (visitedTables[pid]?.has(table.id)) p += W_VISITED_TABLE;
    if (table.captainMemberId && metWith[pid]?.has(table.captainMemberId)) p += W_MET_WITH;
    for (const otherId of assignedIds) {
      if (metWith[pid]?.has(otherId)) p += W_MET_WITH;
    }
    const category = getCategory(pid);
    let catCount = 0;
    for (const id of assignedIds) {
      if (getCategory(id) === category) catCount++;
    }
    if (table.captainMemberId && getCategory(table.captainMemberId) === category) catCount++;
    const maxAllowed = maxAllowedPerCategory[category];
    if (maxAllowed !== undefined && catCount >= maxAllowed) {
      p += W_QUOTA_EXCEED * (catCount - maxAllowed + 1);
    }
    p += catCount * W_CAT_BALANCE;
    return p;
  };

  // 3. Randomized Greedy + 2-Opt Local Swap Search
  const RESTARTS = 40;
  let bestAssignment = null;
  let lowestTotalScore = Infinity;

  for (let r = 0; r < RESTARTS; r++) {
    const assignments = {};
    activeTables.forEach(t => { assignments[t.id] = []; });

    const shuffledParticipants = [];
    shuffleArray(allCategories).forEach(cat => {
      const inCat = participantIds.filter(id => getCategory(id) === cat);
      shuffledParticipants.push(...shuffleArray(inCat));
    });

    for (const pid of shuffledParticipants) {
      let bestTableId = null;
      let minTablePenalty = Infinity;
      const shuffledTables = shuffleArray(activeTables);

      // First pass: respect target balanced table size; fallback to _maxCapacity if needed
      for (const table of shuffledTables) {
        const currentAssigned = assignments[table.id];
        const totalPeople = currentAssigned.length + (table.captainMemberId ? 1 : 0);
        if (totalPeople >= table._targetSize) continue;

        const p = incrementalPenalty(pid, table, currentAssigned);
        if (p < minTablePenalty) {
          minTablePenalty = p;
          bestTableId = table.id;
        }
      }

      if (!bestTableId) {
        for (const table of shuffledTables) {
          const currentAssigned = assignments[table.id];
          const totalPeople = currentAssigned.length + (table.captainMemberId ? 1 : 0);
          if (totalPeople >= table._maxCapacity) continue;

          const p = incrementalPenalty(pid, table, currentAssigned);
          if (p < minTablePenalty) {
            minTablePenalty = p;
            bestTableId = table.id;
          }
        }
      }

      if (bestTableId) {
        assignments[bestTableId].push(pid);
      }
    }

    // 2-Opt Swap Optimization to eliminate any remaining repeat meetings / table visits
    const tableScores = {};
    activeTables.forEach(t => {
      tableScores[t.id] = scoreTable(t, assignments[t.id]);
    });

    let improved = true;
    let swapPasses = 0;
    while (improved && swapPasses < 25) {
      improved = false;
      swapPasses++;

      for (let t1Idx = 0; t1Idx < activeTables.length; t1Idx++) {
        const t1 = activeTables[t1Idx];
        if (tableScores[t1.id] < W_VISITED_TABLE) continue; // Only optimize tables with collisions/visits

        const list1 = assignments[t1.id];
        for (let i = 0; i < list1.length; i++) {
          const pid1 = list1[i];
          // Check if pid1 actually has a collision or visited table at t1
          const hasIssue1 =
            visitedTables[pid1]?.has(t1.id) ||
            (t1.captainMemberId && metWith[pid1]?.has(t1.captainMemberId)) ||
            list1.some(other => other !== pid1 && metWith[pid1]?.has(other));
          if (!hasIssue1) continue;

          let swapped = false;
          for (let t2Idx = 0; t2Idx < activeTables.length && !swapped; t2Idx++) {
            if (t1Idx === t2Idx) continue;
            const t2 = activeTables[t2Idx];
            const list2 = assignments[t2.id];

            for (let j = 0; j < list2.length; j++) {
              const pid2 = list2[j];
              const oldPairScore = tableScores[t1.id] + tableScores[t2.id];

              // Try swap
              list1[i] = pid2;
              list2[j] = pid1;
              const newScore1 = scoreTable(t1, list1);
              const newScore2 = scoreTable(t2, list2);

              if (newScore1 + newScore2 < oldPairScore) {
                tableScores[t1.id] = newScore1;
                tableScores[t2.id] = newScore2;
                improved = true;
                swapped = true;
                break;
              } else {
                // Revert
                list1[i] = pid1;
                list2[j] = pid2;
              }
            }
          }
        }
      }
    }

    const totalScore = Object.values(tableScores).reduce((a, b) => a + b, 0);
    if (totalScore < lowestTotalScore) {
      lowestTotalScore = totalScore;
      bestAssignment = {};
      for (const [k, v] of Object.entries(assignments)) {
        bestAssignment[k] = [...v];
      }
    }

    // Stop early if 0 repeat meetings AND 0 visited-table collisions
    if (lowestTotalScore < W_VISITED_TABLE) break;
  }

  // Count actual repeat meetings in bestAssignment
  let repeatMeetings = 0;
  for (const t of activeTables) {
    const assigned = bestAssignment[t.id] || [];
    const allAtTable = t.captainMemberId ? [t.captainMemberId, ...assigned] : assigned;
    for (let i = 0; i < allAtTable.length; i++) {
      for (let j = i + 1; j < allAtTable.length; j++) {
        if (metWith[allAtTable[i]]?.has(allAtTable[j])) repeatMeetings++;
      }
    }
  }

  return {
    allocations: bestAssignment,
    penaltyScore: repeatMeetings,
    isPerfect: repeatMeetings === 0
  };
}
