import { useCallback, useEffect, useState } from 'react';
import { parseISO } from 'date-fns';
import api from '../../utils/api';
import { getNextDays, generateTimeSlots, formatDate } from '../../utils/helpers';
import { toast } from 'react-toastify';

const TIME_SLOTS = generateTimeSlots(8, 20, 30);

const DoctorSlots = () => {
  const [savedSlots,    setSavedSlots]    = useState([]);
  const [selectedDate,  setSelectedDate]  = useState('');
  const [selectedTimes, setSelectedTimes] = useState([]); // start times, e.g. "09:30"
  const [saving,        setSaving]        = useState(false);

  const days = getNextDays(14);

  const freeTimesOn = (slots, date) => slots.filter((s) => s.date === date && !s.isBooked).map((s) => s.startTime);

  const loadSlots = useCallback(async () => {
    try {
      const { data } = await api.get('/auth/me');
      setSavedSlots(data.doctorProfile?.slots || []);
    } catch {
      toast.error('Could not load your saved slots');
    }
  }, []);

  useEffect(() => { loadSlots(); }, [loadSlots]);

  const slotsOnDate = savedSlots.filter((s) => s.date === selectedDate);
  const bookedTimes = new Set(slotsOnDate.filter((s) => s.isBooked).map((s) => s.startTime));
  const hadFreeSlots = freeTimesOn(savedSlots, selectedDate).length > 0;

  // picking a day shows what is already saved for it, so it can be edited or cleared
  const pickDate = (day) => {
    setSelectedDate(day);
    setSelectedTimes(freeTimesOn(savedSlots, day));
  };

  const toggleSlot = (time) => {
    if (bookedTimes.has(time)) return;
    setSelectedTimes((prev) => (prev.includes(time) ? prev.filter((t) => t !== time) : [...prev, time]));
  };

  const handleSave = async () => {
    if (!selectedDate) { toast.error('Select a date'); return; }
    if (selectedTimes.length === 0 && !hadFreeSlots) { toast.error('Select at least one time slot'); return; }

    const slots = TIME_SLOTS
      .filter((s) => selectedTimes.includes(s.startTime) && !bookedTimes.has(s.startTime))
      .map((s) => ({ date: selectedDate, startTime: s.startTime, endTime: s.endTime }));

    setSaving(true);
    try {
      // `dates` tells the server which day is being edited, so an empty list clears that day
      const { data } = await api.put('/doctor/me/slots', { slots, dates: [selectedDate] });
      setSavedSlots(data.slots);
      setSelectedTimes(freeTimesOn(data.slots, selectedDate));
      toast.success(slots.length ? `${slots.length} slot(s) saved for ${formatDate(selectedDate)}` : `Slots cleared for ${formatDate(selectedDate)}`);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to save slots');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="animate-fade-in">
      <div className="page-header">
        <h1 className="page-title">Manage Slots</h1>
        <p className="page-subtitle">Set your availability for appointments</p>
      </div>

      {/* Date selection */}
      <div className="card mb-6">
        <h3 className="text-xs font-semibold text-muted uppercase tracking-wider mb-4">Select Date</h3>
        <div className="flex gap-3 overflow-x-auto pb-2 scrollbar-hide">
          {days.map((day) => {
            const d = parseISO(day);
            const count = freeTimesOn(savedSlots, day).length;
            return (
              <button
                key={day}
                onClick={() => pickDate(day)}
                className={`flex-shrink-0 flex flex-col items-center px-4 py-3 rounded-xl border transition-all ${
                  selectedDate === day
                    ? 'bg-primary border-primary text-white shadow-md shadow-teal-500/20'
                    : 'border-slate-200 text-muted hover:border-primary/40 hover:text-dark bg-white'
                }`}
              >
                <span className="text-xs font-medium uppercase">{d.toLocaleDateString('en', { weekday: 'short' })}</span>
                <span className="text-xl font-bold mt-0.5">{d.getDate()}</span>
                <span className="text-xs opacity-70">{d.toLocaleDateString('en', { month: 'short' })}</span>
                {count > 0 && <span className="text-[10px] mt-1 opacity-80">{count} open</span>}
              </button>
            );
          })}
        </div>
      </div>

      {/* Time slot grid */}
      {selectedDate && (
        <div className="card mb-6 animate-fade-in">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-xs font-semibold text-muted uppercase tracking-wider">
              Time Slots · {formatDate(selectedDate)}
            </h3>
            <span className="text-xs font-medium text-primary bg-teal-50 px-2 py-1 rounded-md">{selectedTimes.length} selected</span>
          </div>
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-3">
            {TIME_SLOTS.map((slot) => {
              const isBooked   = bookedTimes.has(slot.startTime);
              const isSelected = selectedTimes.includes(slot.startTime);
              return (
                <button
                  key={slot.startTime}
                  onClick={() => toggleSlot(slot.startTime)}
                  disabled={isBooked}
                  title={isBooked ? 'Already booked by a patient' : ''}
                  className={`py-2 px-2 rounded-xl text-xs font-medium border text-center transition-all ${
                    isBooked
                      ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed line-through'
                      : isSelected
                        ? 'bg-teal-50 border-primary text-primary shadow-sm'
                        : 'border-slate-200 text-slate-500 hover:border-slate-300 hover:text-dark hover:bg-slate-50 bg-white'
                  }`}
                >
                  {slot.startTime}
                </button>
              );
            })}
          </div>

          <div className="mt-6 flex items-center gap-4">
            <button
              onClick={() => setSelectedTimes(TIME_SLOTS.map((s) => s.startTime).filter((t) => !bookedTimes.has(t)))}
              className="text-sm font-medium text-primary hover:text-teal-700 transition-colors"
            >
              Select all
            </button>
            <button
              onClick={() => setSelectedTimes([])}
              className="text-sm font-medium text-slate-400 hover:text-slate-600 transition-colors"
            >
              Clear all
            </button>
            <button
              onClick={handleSave}
              disabled={saving}
              className="btn-primary ml-auto py-2.5 px-6 text-sm"
            >
              {saving ? 'Saving…' : selectedTimes.length === 0 && hadFreeSlots ? 'Clear this day' : `Save ${selectedTimes.length} Slot(s)`}
            </button>
          </div>
        </div>
      )}

      {/* Help */}
      <div className="p-4 rounded-xl bg-teal-50 border border-teal-100 flex items-start gap-3">
        <span className="text-xl"></span>
        <p className="text-sm text-slate-600 mt-0.5">
          <span className="text-primary font-medium">Tip:</span> Pick a date to see what you've already saved for it, adjust the times, and click Save. Other dates are never affected, and slots already booked by patients stay locked.
        </p>
      </div>
    </div>
  );
};

export default DoctorSlots;
