import React, { useState } from 'react';
import { collection, addDoc } from 'firebase/firestore';
import { db, auth } from './firebase';
import { format } from 'date-fns';
import { Save, CheckCircle, AlertCircle } from 'lucide-react';

export default function ManualEntry({ isGoogleConnected }: { isGoogleConnected: boolean }) {
  const [foodItem, setFoodItem] = useState('');
  const [calories, setCalories] = useState('');
  const [protein, setProtein] = useState('');
  const [carbs, setCarbs] = useState('');
  const [fat, setFat] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'success' | 'error'>('idle');

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!auth.currentUser) return;
    
    setIsSaving(true);
    setSaveStatus('idle');

    try {
      const now = new Date();
      const dateStr = format(now, 'yyyy-MM-dd');
      const timeStr = format(now, 'HH:mm:ss');
      const timestampStr = now.toISOString();

      const mealData = {
        userId: auth.currentUser.uid,
        date: dateStr,
        timestamp: timestampStr,
        foodItem: foodItem.trim().substring(0, 500) || 'Unknown Food',
        calories: Math.max(0, Number(calories) || 0),
        protein: Math.max(0, Number(protein) || 0),
        carbs: Math.max(0, Number(carbs) || 0),
        fat: Math.max(0, Number(fat) || 0),
        source: 'manual'
      };

      // Save to Firestore
      await addDoc(collection(db, `users/${auth.currentUser.uid}/meals`), mealData);

      // Save to Google Sheets if connected
      if (isGoogleConnected) {
        const sheetValues = [
          dateStr,
          timeStr,
          foodItem,
          String(mealData.calories),
          String(mealData.protein),
          String(mealData.carbs),
          String(mealData.fat)
        ];

        const res = await fetch('/api/sheets/append', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ values: sheetValues }),
        });

        if (!res.ok) {
          const errorData = await res.json();
          console.warn('Saved to Firestore, but failed to save to Google Sheets:', errorData);
          alert(`Saved to app, but failed to save to Google Sheets: ${errorData.error || 'Unknown error'}`);
        }
      }

      setSaveStatus('success');
      setFoodItem('');
      setCalories('');
      setProtein('');
      setCarbs('');
      setFat('');
      
      setTimeout(() => setSaveStatus('idle'), 3000);
    } catch (error: any) {
      console.error('Save error:', error);
      setSaveStatus('error');
      alert(`Failed to save meal: ${error.message}`);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="y2k-border p-6 w-full max-w-md mx-auto">
      <h2 className="text-3xl text-y2k-cyan border-b-2 border-y2k-cyan pb-2 mb-6">MANUAL ENTRY</h2>
      
      <form onSubmit={handleSave} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <label className="text-y2k-lime text-xl">FOOD ITEM</label>
          <input 
            type="text" 
            required
            className="y2k-input p-2 text-xl w-full"
            value={foodItem}
            onChange={(e) => setFoodItem(e.target.value)}
            placeholder="e.g., Chicken Breast"
          />
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div className="flex flex-col gap-1">
            <label className="text-y2k-pink text-xl">CALORIES</label>
            <input 
              type="number" 
              required min="0"
              className="y2k-input p-2 text-xl w-full"
              value={calories}
              onChange={(e) => setCalories(e.target.value)}
              placeholder="0"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-y2k-lime text-xl">PROTEIN (g)</label>
            <input 
              type="number" 
              required min="0"
              className="y2k-input p-2 text-xl w-full"
              value={protein}
              onChange={(e) => setProtein(e.target.value)}
              placeholder="0"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-y2k-pink text-xl">CARBS (g)</label>
            <input 
              type="number" 
              required min="0"
              className="y2k-input p-2 text-xl w-full"
              value={carbs}
              onChange={(e) => setCarbs(e.target.value)}
              placeholder="0"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-yellow-400 text-xl">FAT (g)</label>
            <input 
              type="number" 
              required min="0"
              className="y2k-input p-2 text-xl w-full"
              value={fat}
              onChange={(e) => setFat(e.target.value)}
              placeholder="0"
            />
          </div>
        </div>

        <button 
          type="submit"
          className="y2k-button py-3 text-xl font-bold flex items-center justify-center gap-2 mt-4 disabled:opacity-50"
          disabled={isSaving || !auth.currentUser}
        >
          {isSaving ? (
            'SAVING...'
          ) : saveStatus === 'success' ? (
            <>
              <CheckCircle size={20} />
              SAVED!
            </>
          ) : (
            <>
              <Save size={20} />
              LOG MEAL
            </>
          )}
        </button>

        {!auth.currentUser && (
          <p className="text-y2k-pink text-sm text-center flex items-center justify-center gap-1 mt-2">
            <AlertCircle size={14} />
            Please login to log meals
          </p>
        )}
      </form>
    </div>
  );
}
