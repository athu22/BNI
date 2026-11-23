/**
 * BNI Conclave Shuffling Algorithm (Configurable Table Size & Chapter Quotas)
 * 
 * Objectives:
 * 1. Configurable table capacity (Total members per table: e.g. 4, 5, 6, 7, 8).
 * 2. Configurable chapter quota per table (How many members from each chapter sit at one table, e.g. S: 2, A: 2).
 * 3. Captains are fixed to their assigned tables.
 * 4. A participant should not visit a table they have already visited in previous rounds.
 * 5. A participant should not sit with someone (Captain or other participant) they have already sat with.
 */

// Helper to shuffle an array (Fisher-Yates)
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

  // Configurable Total Members per table (default: 6)
  const MAX_TABLE_SIZE = parseInt(options.tableCapacity, 10) || 6;

  const totalMembers = activeMembers.length;
  const neededTablesCount = Math.ceil(totalMembers / MAX_TABLE_SIZE);

  if (neededTablesCount > tables.length) {
    throw new Error(
      `Not enough tables! You have ${totalMembers} members, which requires at least ${neededTablesCount} tables for ${MAX_TABLE_SIZE} members per table. Please create more tables.`
    );
  }

  // Active tables have a hard upper limit of MAX_TABLE_SIZE
  const activeTables = tables.slice(0, neededTablesCount).map(t => ({
    ...t,
    _maxCapacity: MAX_TABLE_SIZE
  }));

  // 1. Identify Captains (Fixed) and Floating Participants for ACTIVE tables
  const captainIds = new Set(activeTables.map(t => t.captainMemberId).filter(Boolean));
  
  // Captains of INACTIVE tables automatically become floating participants
  const participants = activeMembers.filter(m => !captainIds.has(m.id));
  const participantIds = participants.map(p => p.id);

  // Helper to determine Category based on memberCode or chapter
  const getCategory = (id) => {
    const m = activeMembers.find(member => member.id === id);
    const code = m?.memberCode?.trim().toUpperCase() || '';
    const match = code.match(/^([A-Z]+)/);
    if (match) return match[1];
    if (m?.chapter && m.chapter !== 'No Chapter') {
      return m.chapter.trim().charAt(0).toUpperCase();
    }
    return 'OTHER';
  };

  // Find all distinct categories present
  const allCategories = Array.from(new Set(activeMembers.map(m => getCategory(m.id))));

  // Normalized chapterQuotas from options (e.g. { 'S': 2, 'A': 2 })
  const chapterQuotas = {};
  if (options.chapterQuotas) {
    Object.entries(options.chapterQuotas).forEach(([k, v]) => {
      if (k && v !== undefined && !isNaN(parseInt(v, 10))) {
        chapterQuotas[k.trim().toUpperCase()] = parseInt(v, 10);
      }
    });
  }

  // Calculate maximum allowed per table for each chapter category
  const maxAllowedPerCategory = {};
  allCategories.forEach(cat => {
    // If user specified an explicit quota for this chapter (e.g. 2 per table), use it!
    if (chapterQuotas[cat] !== undefined && chapterQuotas[cat] > 0) {
      maxAllowedPerCategory[cat] = chapterQuotas[cat];
    } else {
      // Otherwise, fair share distribution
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

  // Populate history from previous rounds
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

  // 3. The Assignment Algorithm (Randomized Greedy with Restarts)
  const RESTARTS = 50;
  let bestAssignment = null;
  let lowestPenalty = Infinity;

  for (let r = 0; r < RESTARTS; r++) {
    let currentPenalty = 0;
    
    const assignments = {};
    activeTables.forEach(t => assignments[t.id] = []);

    // Process participants category-by-category to ensure clean quotas
    const shuffledParticipants = [];
    allCategories.forEach(cat => {
      const inCat = participantIds.filter(id => getCategory(id) === cat);
      shuffledParticipants.push(...shuffleArray(inCat));
    });

    // Assign each participant
    for (const pid of shuffledParticipants) {
      const category = getCategory(pid);
      let bestTable = null;
      let minTablePenalty = Infinity;

      const shuffledTables = shuffleArray(activeTables);

      for (const table of shuffledTables) {
        let penalty = 0;
        
        const currentAssigned = assignments[table.id];
        const totalPeople = currentAssigned.length + (table.captainMemberId ? 1 : 0);
        
        // --- HARD CAPACITY LIMIT ---
        if (totalPeople >= table._maxCapacity) {
          continue; 
        }

        // --- CHAPTER DISTRIBUTION PENALTIES ---
        // Count how many of this category are currently at this table (including captain)
        let catCount = 0;
        currentAssigned.forEach(id => {
          if (getCategory(id) === category) catCount++;
        });
        if (table.captainMemberId && getCategory(table.captainMemberId) === category) {
          catCount++;
        }

        // Strongly penalize exceeding chapter quota
        const maxAllowed = maxAllowedPerCategory[category];
        if (maxAllowed !== undefined && catCount >= maxAllowed) {
          penalty += 10000000 * (catCount - maxAllowed + 1);
        }

        // Slight preference for tables with fewer members of this chapter (natural balance)
        penalty += catCount * 5000;

        // Balance table sizes across tables
        penalty += totalPeople * 200;

        // --- HISTORICAL COLLISION PENALTIES ---
        if (visitedTables[pid].has(table.id)) {
          penalty += 1000;
        }

        if (table.captainMemberId && metWith[pid].has(table.captainMemberId)) {
          penalty += 500;
        }

        for (const existingPid of currentAssigned) {
          if (metWith[pid].has(existingPid)) {
            penalty += 500;
          }
        }

        if (penalty < minTablePenalty) {
          minTablePenalty = penalty;
          bestTable = table.id;
        }
      }

      if (bestTable) {
        assignments[bestTable].push(pid);
        currentPenalty += minTablePenalty;
      } else {
        currentPenalty += 100000000;
      }
    }

    if (currentPenalty < lowestPenalty) {
      lowestPenalty = currentPenalty;
      bestAssignment = assignments;
    }

    if (lowestPenalty < 500) break;
  }

  return {
    allocations: bestAssignment,
    penaltyScore: lowestPenalty,
    isPerfect: lowestPenalty < 500
  };
}
