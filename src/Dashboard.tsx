import React, { useState, useEffect } from 'react';
import { collection, query, onSnapshot, orderBy, deleteDoc, doc } from 'firebase/firestore';
import { db, auth } from './firebase';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, LineChart, Line } from 'recharts';
import { format, subDays, parseISO, startOfDay } from 'date-fns';
import { Trash2 } from 'lucide-react';

export default function Dashboard({ isGoogleConnected }: { isGoogleConnected?: boolean }) {
  const [meals, setMeals] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [mealToDelete, setMealToDelete] = useState<any | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!auth.currentUser) return;

    const q = query(
      collection(db, `users/${auth.currentUser.uid}/meals`),
      orderBy('timestamp', 'desc')
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const mealData = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      }));
      setMeals(mealData);
      setLoading(false);
    }, (error) => {
      console.error("Error fetching meals:", error);
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  const confirmDelete = async () => {
    if (!auth.currentUser || !mealToDelete) return;
    
    const meal = mealToDelete;
    setMealToDelete(null);
    setDeletingId(meal.id);
    
    try {
      // 1. Delete from Firestore
      await deleteDoc(doc(db, `users/${auth.currentUser.uid}/meals`, meal.id));

      // 2. Delete from Google Sheets if connected
      if (isGoogleConnected) {
        const mealTime = format(parseISO(meal.timestamp), 'HH:mm:ss');
        
        const res = await fetch('/api/sheets/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            date: meal.date,
            time: mealTime,
            foodItem: meal.foodItem
          }),
        });

        if (!res.ok) {
          const errorData = await res.json();
          console.warn('Deleted from Firestore, but failed to delete from Google Sheets:', errorData);
          setErrorMsg(`Deleted from app, but failed to delete from Google Sheets: ${errorData.error || 'Unknown error'}`);
        }
      }
    } catch (error: any) {
      console.error('Delete error:', error);
      setErrorMsg(`Failed to delete meal: ${error.message}`);
    } finally {
      setDeletingId(null);
    }
  };

  const handleDeleteClick = (meal: any) => {
    setMealToDelete(meal);
  };

  if (loading) {
    return <div className="text-y2k-silver text-2xl text-center mt-10 animate-pulse">LOADING DATA...</div>;
  }

  // Process data for charts
  const today = startOfDay(new Date());
  const last7Days = Array.from({ length: 7 }).map((_, i) => format(subDays(today, 6 - i), 'yyyy-MM-dd'));

  const dailyTotals = last7Days.map(date => {
    const dayMeals = meals.filter(m => m.date === date);
    return {
      date: format(parseISO(date), 'MMM dd'),
      calories: dayMeals.reduce((sum, m) => sum + (Number(m.calories) || 0), 0),
      protein: dayMeals.reduce((sum, m) => sum + (Number(m.protein) || 0), 0),
      carbs: dayMeals.reduce((sum, m) => sum + (Number(m.carbs) || 0), 0),
      fat: dayMeals.reduce((sum, m) => sum + (Number(m.fat) || 0), 0),
    };
  });

  const todayTotals = dailyTotals[dailyTotals.length - 1];

  return (
    <div className="flex flex-col gap-8 w-full max-w-4xl">
      <div className="y2k-border p-6">
        <h2 className="text-3xl text-y2k-cyan border-b-2 border-y2k-cyan pb-2 mb-4">TODAY'S SUMMARY</h2>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div className="bg-black/50 p-4 border border-y2k-silver flex flex-col items-center rounded-xl">
            <span className="text-y2k-silver text-sm">CALORIES</span>
            <span className="text-y2k-cyan text-3xl">{todayTotals.calories}</span>
          </div>
          <div className="bg-black/50 p-4 border border-y2k-silver flex flex-col items-center rounded-xl">
            <span className="text-y2k-silver text-sm">PROTEIN (g)</span>
            <span className="text-y2k-lime text-3xl">{todayTotals.protein}</span>
          </div>
          <div className="bg-black/50 p-4 border border-y2k-silver flex flex-col items-center rounded-xl">
            <span className="text-y2k-silver text-sm">CARBS (g)</span>
            <span className="text-y2k-pink text-3xl">{todayTotals.carbs}</span>
          </div>
          <div className="bg-black/50 p-4 border border-y2k-silver flex flex-col items-center rounded-xl">
            <span className="text-y2k-silver text-sm">FAT (g)</span>
            <span className="text-yellow-400 text-3xl">{todayTotals.fat}</span>
          </div>
        </div>
      </div>

      <div className="y2k-border p-6">
        <h2 className="text-3xl text-y2k-pink border-b-2 border-y2k-pink pb-2 mb-4">7-DAY CALORIE TREND</h2>
        <div className="h-64 w-full bg-black/50 p-2 border border-y2k-silver rounded-xl">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={dailyTotals}>
              <CartesianGrid strokeDasharray="3 3" stroke="#404040" />
              <XAxis dataKey="date" stroke="#c0c0c0" tick={{fontFamily: 'Space Grotesk'}} />
              <YAxis stroke="#c0c0c0" tick={{fontFamily: 'Space Grotesk'}} />
              <Tooltip 
                contentStyle={{ backgroundColor: 'rgba(0,0,0,0.8)', border: '1px solid #ff00ff', fontFamily: 'Space Grotesk', borderRadius: '8px' }}
                itemStyle={{ color: '#00ffff' }}
              />
              <Line type="monotone" dataKey="calories" stroke="#ff00ff" strokeWidth={3} dot={{ fill: '#00ffff', r: 4 }} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="y2k-border p-6">
        <h2 className="text-3xl text-y2k-lime border-b-2 border-y2k-lime pb-2 mb-4">7-DAY MACROS</h2>
        <div className="h-64 w-full bg-black/50 p-2 border border-y2k-silver rounded-xl">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={dailyTotals}>
              <CartesianGrid strokeDasharray="3 3" stroke="#404040" />
              <XAxis dataKey="date" stroke="#c0c0c0" tick={{fontFamily: 'Space Grotesk'}} />
              <YAxis stroke="#c0c0c0" tick={{fontFamily: 'Space Grotesk'}} />
              <Tooltip 
                contentStyle={{ backgroundColor: 'rgba(0,0,0,0.8)', border: '1px solid #00ff00', fontFamily: 'Space Grotesk', borderRadius: '8px' }}
              />
              <Legend wrapperStyle={{ fontFamily: 'Space Grotesk' }} />
              <Bar dataKey="protein" stackId="a" fill="#00ff00" name="Protein" />
              <Bar dataKey="carbs" stackId="a" fill="#ff00ff" name="Carbs" />
              <Bar dataKey="fat" stackId="a" fill="#eab308" name="Fat" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="y2k-border p-6">
        <h2 className="text-3xl text-y2k-silver border-b-2 border-y2k-silver pb-2 mb-4">RECENT MEALS</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b-2 border-y2k-silver text-y2k-cyan">
                <th className="p-2">DATE</th>
                <th className="p-2">FOOD ITEM</th>
                <th className="p-2">CALS</th>
                <th className="p-2">PRO</th>
                <th className="p-2">CARBS</th>
                <th className="p-2">FAT</th>
                <th className="p-2">SRC</th>
                <th className="p-2"></th>
              </tr>
            </thead>
            <tbody>
              {meals.slice(0, 10).map(meal => (
                <tr key={meal.id} className="border-b border-[#808080] hover:bg-white/5 transition-colors">
                  <td className="p-2">{meal.date}</td>
                  <td className="p-2 truncate max-w-[150px]">{meal.foodItem}</td>
                  <td className="p-2">{meal.calories}</td>
                  <td className="p-2">{meal.protein}</td>
                  <td className="p-2">{meal.carbs}</td>
                  <td className="p-2">{meal.fat}</td>
                  <td className="p-2 text-xs">{meal.source.toUpperCase()}</td>
                  <td className="p-2 text-right">
                    <button 
                      onClick={() => handleDeleteClick(meal)}
                      disabled={deletingId === meal.id}
                      className="text-y2k-pink hover:text-white transition-colors disabled:opacity-50"
                      title="Delete Meal"
                    >
                      <Trash2 size={16} />
                    </button>
                  </td>
                </tr>
              ))}
              {meals.length === 0 && (
                <tr>
                  <td colSpan={8} className="p-4 text-center text-y2k-silver">NO MEALS LOGGED YET</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Delete Confirmation Modal */}
      {mealToDelete && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4">
          <div className="bg-black border-2 border-y2k-pink p-6 max-w-md w-full rounded-xl flex flex-col gap-4">
            <h3 className="text-2xl text-y2k-pink font-bold">CONFIRM DELETION</h3>
            <p className="text-y2k-silver">
              Are you sure you want to delete "<span className="text-white">{mealToDelete.foodItem}</span>"?
            </p>
            <div className="flex justify-end gap-4 mt-4">
              <button 
                onClick={() => setMealToDelete(null)}
                className="px-4 py-2 border border-y2k-silver text-y2k-silver hover:bg-white/10 transition-colors"
              >
                CANCEL
              </button>
              <button 
                onClick={confirmDelete}
                className="px-4 py-2 bg-y2k-pink text-black font-bold hover:bg-white transition-colors"
              >
                DELETE
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Error Modal */}
      {errorMsg && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4">
          <div className="bg-black border-2 border-y2k-pink p-6 max-w-md w-full rounded-xl flex flex-col gap-4">
            <h3 className="text-2xl text-y2k-pink font-bold">ERROR</h3>
            <p className="text-y2k-silver">{errorMsg}</p>
            <div className="flex justify-end mt-4">
              <button 
                onClick={() => setErrorMsg(null)}
                className="px-4 py-2 bg-y2k-pink text-black font-bold hover:bg-white transition-colors"
              >
                CLOSE
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
