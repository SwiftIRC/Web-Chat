// What someone of one rank may do to someone of another. The server decides
// in the end; this only hides buttons that could not work.
// Ranks: owner 5, admin 4, operator 3, half-operator 2, voiced 1, member 0.

export function allowedActions(mine, theirs) {
  const actions = ['message', 'whois'];
  const mayAct = mine >= 3 ? theirs <= mine : mine === 2 && theirs < 2;
  if (!mayAct) return actions;
  if (mine >= 3 && theirs < 3) actions.push('op');
  if (mine >= 3 && theirs === 3) actions.push('deop');
  if (theirs === 0) actions.push('voice');
  if (theirs === 1) actions.push('devoice');
  return [...actions, 'kick', 'ban'];
}
