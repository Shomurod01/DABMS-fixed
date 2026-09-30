// upcoming half-hour slots for the next 7 days, so demo data never ends up in the past
const upcomingSlots = (times) => {
  const slots = [];
  for (let i = 1; i <= 7; i++) {
    const d = new Date();
    d.setDate(d.getDate() + i);
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    for (const [startTime, endTime] of times) slots.push({ date, startTime, endTime, isBooked: false });
  }
  return slots;
};

module.exports = { upcomingSlots };
