/**
 * Merge isolated `table_referrals` documents into `rounds` objects
 * so all consumers (`round.referrals[tableId]`) read seamlessly while
 * each captain writes to their own isolated document (`table_referrals/{roundId}_{tableId}`).
 */
export function mergeTableReferralsIntoRounds(roundsData, tableReferralsDocs) {
  const byRound = {};

  tableReferralsDocs.forEach((docData) => {
    const { roundId, tableId, referrals } = docData;
    if (!roundId || !tableId) return;
    if (!byRound[roundId]) byRound[roundId] = {};
    byRound[roundId][tableId] = referrals || {};
  });

  return roundsData.map((round) => ({
    ...round,
    referrals: {
      ...(round.referrals || {}),
      ...(byRound[round.id] || {}),
    },
  }));
}
