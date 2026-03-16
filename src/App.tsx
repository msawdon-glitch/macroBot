/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { GoogleGenAI } from '@google/genai';
import { Upload, FileImage, Send, Save, CheckCircle, AlertCircle, LogOut, LogIn, LayoutDashboard, Camera, Edit3 } from 'lucide-react';
import Markdown from 'react-markdown';
import { format } from 'date-fns';
import { signInWithPopup, signOut, onAuthStateChanged, User, GoogleAuthProvider } from 'firebase/auth';
import { collection, addDoc } from 'firebase/firestore';
import { auth, googleProvider, db } from './firebase';
import Dashboard from './Dashboard';
import ManualEntry from './ManualEntry';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [isGoogleConnected, setIsGoogleConnected] = useState(false);
  const [activeTab, setActiveTab] = useState<'tracker' | 'dashboard' | 'manual'>('tracker');
  
  const [image, setImage] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [description, setDescription] = useState('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [csvData, setCsvData] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'success' | 'error'>('idle');
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    checkGoogleAuthStatus();
    
    const handleMessage = (event: MessageEvent) => {
      if (!event.origin.endsWith('.run.app') && !event.origin.includes('localhost')) {
        return;
      }
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        checkGoogleAuthStatus();
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  const checkGoogleAuthStatus = async () => {
    try {
      const res = await fetch('/api/auth/status');
      const data = await res.json();
      setIsGoogleConnected(data.authenticated);
    } catch (e) {
      console.error('Failed to check auth status', e);
    }
  };

  const handleFirebaseLogin = async () => {
    try {
      const result = await signInWithPopup(auth, googleProvider);
      
      // Get the Google Access Token
      const credential = GoogleAuthProvider.credentialFromResult(result);
      const token = credential?.accessToken;
      
      if (token) {
        // Send token to backend to set the cookie
        await fetch('/api/auth/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ access_token: token })
        });
        checkGoogleAuthStatus();
      }
    } catch (error) {
      console.error('Firebase login error:', error);
      alert('Failed to log in.');
    }
  };

  const handleFirebaseLogout = async () => {
    try {
      await signOut(auth);
      await fetch('/api/auth/logout', { method: 'POST' });
      checkGoogleAuthStatus();
    } catch (error) {
      console.error('Firebase logout error:', error);
    }
  };

  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      setImage(file);
      const reader = new FileReader();
      reader.onloadend = () => {
        setImagePreview(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleAnalyze = async () => {
    if (!image && !description) {
      alert('Please provide an image or a description of your meal!');
      return;
    }

    setIsAnalyzing(true);
    setResult(null);
    setCsvData(null);
    setSaveStatus('idle');

    try {
      const parts: any[] = [];
      
      if (image) {
        const base64Data = imagePreview?.split(',')[1];
        if (base64Data) {
          parts.push({
            inlineData: {
              data: base64Data,
              mimeType: image.type,
            },
          });
        }
      }

      const prompt = `Role: You are a high-precision Nutrition & Dietetics AI. Your goal is to convert food imagery and text descriptions into accurate macronutrient data.

Visual Analysis: Identify all food components in the image. Use common objects (plates, cutlery) to estimate portion sizes.

Context Integration: If a text description is provided, treat it as the "source of truth" for hidden ingredients (e.g., cooking oils, types of milk, hidden sweeteners).

Database Look-up: Use standard nutritional averages (e.g., USDA data) for your estimations. If an image of a specific product is provided (e.g. "Fairlife Core Power Elite 42g Protein Milk"), look up the macros and calories for that product.

Output Requirements:

The Breakdown: Provide a brief bulleted list of the identified items and their estimated weights/volumes.

Nutritional Data: Summarize the nutritional data (Calories, Protein, Carbs, Fat) in clear text using bullet points.

The CSV String: Analyze the food and provide the results in a clear Markdown table with the columns: Date, Timestamp, Food Item, Calories, Protein, Carbs, Fat. Below the table, provide a single line of comma-separated values (CSV format) for easy copying. The CSV line MUST be enclosed in a code block labeled \`csv\`.
Use the current date and time for the Date and Timestamp columns.

Confidence Score: Briefly state if your estimate is "High Confidence" (clear photo, simple food) or "Speculative" (complex mixed dish).

User Description: ${description || 'None provided.'}`;

      parts.push({ text: prompt });

      const response = await ai.models.generateContent({
        model: 'gemini-3.1-pro-preview',
        contents: { parts },
      });

      const text = response.text || '';
      setResult(text);

      // Extract CSV from code block
      const csvMatch = text.match(/\`\`\`csv\n(.*?)\n\`\`\`/s);
      if (csvMatch && csvMatch[1]) {
        setCsvData(csvMatch[1].trim());
      } else {
        // Fallback: try to find a line with 7 comma-separated values
        const lines = text.split('\n');
        const possibleCsv = lines.find(line => line.split(',').length === 7 && !line.includes('|'));
        if (possibleCsv) {
          setCsvData(possibleCsv.trim());
        }
      }

    } catch (error) {
      console.error('Analysis error:', error);
      alert('Failed to analyze meal. Please try again.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleSaveMeal = async () => {
    if (!csvData) return;
    if (!user) {
      alert('Please login to save meals.');
      return;
    }
    
    setIsSaving(true);
    setSaveStatus('idle');

    try {
      const values = csvData.split(',').map(v => v.trim().replace(/^"|"$/g, ''));
      
      const now = new Date();
      const dateStr = format(now, 'yyyy-MM-dd');
      const timeStr = format(now, 'HH:mm:ss');
      
      let foodItem = 'Unknown Food';
      let calories = 0, protein = 0, carbs = 0, fat = 0;

      if (values.length >= 5) {
        const offset = values.length >= 7 ? 2 : 0;
        const parsedFoodItem = values[offset] ? values[offset].trim() : '';
        foodItem = parsedFoodItem.length > 0 ? parsedFoodItem.substring(0, 500) : 'Unknown Food';
        
        const parseNumber = (val: string) => {
          if (!val) return 0;
          const numStr = val.replace(/[^0-9.]/g, '');
          return Number(numStr) || 0;
        };

        calories = Math.max(0, parseNumber(values[offset + 1]));
        protein = Math.max(0, parseNumber(values[offset + 2]));
        carbs = Math.max(0, parseNumber(values[offset + 3]));
        fat = Math.max(0, parseNumber(values[offset + 4]));
      }

      const finalValues = [dateStr, timeStr, foodItem, String(calories), String(protein), String(carbs), String(fat)];

      // Save to Firestore
      const mealData = {
        userId: user.uid,
        date: dateStr,
        timestamp: now.toISOString(),
        foodItem,
        calories,
        protein,
        carbs,
        fat,
        source: 'ai'
      };

      await addDoc(collection(db, `users/${user.uid}/meals`), mealData);

      // Save to Google Sheets if connected
      if (isGoogleConnected) {
        const res = await fetch('/api/sheets/append', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ values: finalValues }),
        });

        if (!res.ok) {
          const errorData = await res.json();
          console.warn('Saved to Firestore, but failed to save to Google Sheets:', errorData);
          alert(`Saved to app, but failed to save to Google Sheets: ${errorData.error || 'Unknown error'}`);
        }
      }

      setSaveStatus('success');
    } catch (error: any) {
      console.error('Save error:', error);
      setSaveStatus('error');
      alert(`Failed to save meal: ${error.message}`);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="min-h-screen p-4 md:p-8 flex flex-col items-center">
      <div className="w-full max-w-5xl">
        
        {/* Header */}
        <div className="mb-6 text-center">
          <h1 className="glitch chrome-text text-5xl md:text-7xl mb-4" data-text="MACRO TRACKER 3000">
            MACRO TRACKER 3000
          </h1>
          <div className="marquee-container py-2 text-xl font-bold tracking-widest">
            <div className="marquee-content">
              *** TRACK YOUR GAINS *** AI POWERED NUTRITION *** Y2K AESTHETIC *** LOG TO SHEETS *** STAY SHREDDED ***
            </div>
          </div>
        </div>

        {/* Top Bar: Auth & Navigation */}
        <div className="flex flex-col md:flex-row justify-between items-center y2k-border p-4 mb-8 gap-4">
          <div className="flex flex-wrap justify-center gap-2">
            <button 
              className={`y2k-button px-3 py-2 text-sm md:text-base flex items-center gap-2 ${activeTab === 'tracker' ? 'active-tab' : ''}`}
              onClick={() => setActiveTab('tracker')}
            >
              <Camera size={18} /> <span className="hidden sm:inline">AI TRACKER</span><span className="sm:hidden">TRACK</span>
            </button>
            <button 
              className={`y2k-button px-3 py-2 text-sm md:text-base flex items-center gap-2 ${activeTab === 'manual' ? 'active-tab' : ''}`}
              onClick={() => setActiveTab('manual')}
            >
              <Edit3 size={18} /> <span className="hidden sm:inline">MANUAL ENTRY</span><span className="sm:hidden">MANUAL</span>
            </button>
            <button 
              className={`y2k-button px-3 py-2 text-sm md:text-base flex items-center gap-2 ${activeTab === 'dashboard' ? 'active-tab' : ''}`}
              onClick={() => setActiveTab('dashboard')}
            >
              <LayoutDashboard size={18} /> <span className="hidden sm:inline">DASHBOARD</span><span className="sm:hidden">STATS</span>
            </button>
          </div>

          <div className="flex items-center gap-4">
            {user ? (
              <div className="flex flex-col sm:flex-row items-center gap-2 sm:gap-4">
                <span className="text-y2k-lime font-bold text-xs sm:text-sm text-center">
                  LOGGED IN: {user.email}
                  <br/>
                  {isGoogleConnected ? (
                    <span className="text-y2k-cyan text-[10px]">(SHEETS CONNECTED - 1HR LIMIT)</span>
                  ) : (
                    <span className="text-y2k-pink text-[10px]">(SHEETS EXPIRED - RE-LOGIN)</span>
                  )}
                </span>
                <button className="y2k-button px-3 py-1 text-sm flex items-center gap-1" onClick={handleFirebaseLogout}>
                  <LogOut size={16} /> LOGOUT
                </button>
              </div>
            ) : (
              <button className="y2k-button px-4 py-2 flex items-center gap-2 bg-[#00ff00]" onClick={handleFirebaseLogin}>
                <LogIn size={20} /> LOGIN TO CONNECT SHEETS
              </button>
            )}
          </div>
        </div>

        {/* Tab Content */}
        {activeTab === 'dashboard' && (
          <div className="flex justify-center">
            {user ? <Dashboard isGoogleConnected={isGoogleConnected} /> : <div className="text-y2k-pink text-2xl text-center mt-10">PLEASE LOGIN TO VIEW DASHBOARD</div>}
          </div>
        )}

        {activeTab === 'manual' && (
          <div className="flex justify-center">
            <ManualEntry isGoogleConnected={isGoogleConnected} />
          </div>
        )}

        {activeTab === 'tracker' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            
            {/* Left Column: Input */}
            <div className="y2k-border p-6 flex flex-col gap-6">
              <h2 className="text-3xl text-y2k-cyan border-b-2 border-y2k-cyan pb-2">INPUT DATA</h2>
              
              {/* Image Upload */}
              <div className="flex flex-col gap-2">
                <label className="text-y2k-lime text-xl">1. UPLOAD IMAGE (OPTIONAL)</label>
                <div 
                  className="y2k-input p-4 min-h-[150px] flex flex-col items-center justify-center cursor-pointer hover:bg-white/5 transition-colors"
                  onClick={() => fileInputRef.current?.click()}
                >
                  {imagePreview ? (
                    <img src={imagePreview} alt="Preview" className="max-h-[200px] object-contain" />
                  ) : (
                    <div className="flex flex-col items-center text-y2k-silver">
                      <FileImage size={48} className="mb-2" />
                      <span>CLICK TO BROWSE</span>
                    </div>
                  )}
                  <input 
                    type="file" 
                    ref={fileInputRef} 
                    onChange={handleImageChange} 
                    accept="image/*" 
                    className="hidden" 
                  />
                </div>
                {image && (
                  <button 
                    onClick={() => { setImage(null); setImagePreview(null); }}
                    className="text-y2k-pink text-sm self-end hover:underline"
                  >
                    [REMOVE IMAGE]
                  </button>
                )}
              </div>

              {/* Text Description */}
              <div className="flex flex-col gap-2">
                <label className="text-y2k-lime text-xl">2. DESCRIPTION (OPTIONAL)</label>
                <textarea 
                  className="y2k-input p-3 h-32 resize-none"
                  placeholder="e.g., 2 scrambled eggs with a slice of whole wheat toast and 1 tbsp butter..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>

              {/* Analyze Button */}
              <button 
                className="y2k-button py-4 text-2xl font-bold flex items-center justify-center gap-3 mt-4"
                onClick={handleAnalyze}
                disabled={isAnalyzing}
              >
                {isAnalyzing ? (
                  <span className="animate-pulse">ANALYZING...</span>
                ) : (
                  <>
                    <Send size={24} />
                    ANALYZE MEAL
                  </>
                )}
              </button>
            </div>

            {/* Right Column: Output */}
            <div className="flex flex-col gap-8">
              
              {/* Results Section */}
              <div className="y2k-border p-6 flex-grow flex flex-col">
                <h2 className="text-3xl text-y2k-lime border-b-2 border-y2k-lime pb-2 mb-4">ANALYSIS RESULTS</h2>
                
                <div className="flex-grow overflow-auto">
                  {result ? (
                    <div className="markdown-body text-lg space-y-4">
                      <Markdown>{result}</Markdown>
                    </div>
                  ) : (
                    <div className="h-full flex items-center justify-center text-y2k-silver text-xl opacity-50">
                      AWAITING DATA...
                    </div>
                  )}
                </div>

                {csvData && (
                  <div className="mt-6 pt-4 border-t-2 border-y2k-lime flex flex-col gap-4">
                    <div className="bg-black p-3 border border-y2k-silver text-y2k-cyan font-mono text-sm break-all">
                      {csvData}
                    </div>
                    
                    <button 
                      className="y2k-button py-3 text-xl flex items-center justify-center gap-2 disabled:opacity-50"
                      onClick={handleSaveMeal}
                      disabled={!user || isSaving || saveStatus === 'success'}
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
                    
                    {!user && (
                      <p className="text-y2k-pink text-sm text-center flex items-center justify-center gap-1">
                        <AlertCircle size={14} />
                        Please login to save meals
                      </p>
                    )}
                  </div>
                )}
              </div>

            </div>
          </div>
        )}
      </div>
    </div>
  );
}
