// Pure authorization helpers. The id of a populated or unpopulated reference is handled the same way.
const idOf = v => (v == null ? null : String(v._id || v));
exports.idOf = idOf;
exports.isOwner = (user, c) => !!user && user.role === 'citizen' && idOf(c.citizen) === idOf(user._id);
// Officers work on their own assignments and on the unassigned inbox; admins see everything; citizens only their own.
exports.canView = (user, c) => {
  if (!user || !c) return false;
  if (user.role === 'admin') return true;
  if (user.role === 'officer') return !c.assignedTo || idOf(c.assignedTo) === idOf(user._id) || (!!c.escalatedTo && idOf(c.escalatedTo) === idOf(user._id));   // a senior officer sees what was escalated to them
  return exports.isOwner(user, c);
};
exports.canMutateAsStaff = (user, c) => !!user && ['officer', 'admin'].includes(user.role) && exports.canView(user, c);
// MongoDB filter that returns only what this staff member may see (null = no restriction).
exports.staffScope = user => (user.role === 'admin' ? {} : { $or: [{ assignedTo: null }, { assignedTo: user._id }, { escalatedTo: user._id }] });
