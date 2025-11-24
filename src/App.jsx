import React, { useState, useEffect, useMemo } from 'react';
import { 
  Bell, 
  Users, 
  Calendar, 
  CheckCircle, 
  AlertTriangle, 
  Clock, 
  Trash2, 
  PlusCircle,
  X,
  Flame,
  Sun,
  Home,
  AlertCircle
} from 'lucide-react';
import { initializeApp } from 'firebase/app';
import { 
  getAuth, 
  signInWithCustomToken, 
  signInAnonymously, 
  onAuthStateChanged 
} from 'firebase/auth';
import { 
  getFirestore, 
  collection, 
  addDoc, 
  onSnapshot, 
  doc, 
  updateDoc, 
  deleteDoc, 
  serverTimestamp 
} from 'firebase/firestore';

// --- CONFIGURACIÓN DE AFORO ---
const CAPACITY_INTERIOR = 40;
const CAPACITY_EXTERIOR = 60;

// --- Firebase Init ---
// LÓGICA HÍBRIDA:
// 1. Si existe __firebase_config (estamos en el chat), usa la config del chat para que funcione la preview.
// 2. Si no existe (estás en StackBlitz), usa tus claves personales.
const firebaseConfig = typeof __firebase_config !== 'undefined' ? JSON.parse(__firebase_config) : {
  apiKey: "AIzaSyC5_0jANEL_dnqG6TzlrEpdcTibXddlvbs",
  authDomain: "bamboo-brasa-app.firebaseapp.com",
  projectId: "bamboo-brasa-app",
  storageBucket: "bamboo-brasa-app.firebasestorage.app",
  messagingSenderId: "156840862124",
  appId: "1:156840862124:web:d1528f1e0a219489e69a09",
  measurementId: "G-EVYQ57N82Z"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

// ID dinámico para que funcione en ambos sitios (Chat vs Tu Web)
const appId = typeof __app_id !== 'undefined' ? __app_id : "bamboo-brasa-app";

export default function App() {
  const [user, setUser] = useState(null);
  const [reservations, setReservations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [notifications, setNotifications] = useState([]);
  const [showForm, setShowForm] = useState(false);
  
  // Form State
  const [newName, setNewName] = useState('');
  const [newPax, setNewPax] = useState(2);
  const [newDate, setNewDate] = useState(new Date().toISOString().split('T')[0]); // Default today
  const [newTime, setNewTime] = useState('13:00');
  const [newZone, setNewZone] = useState('interior'); 
  const [formError, setFormError] = useState('');

  // --- Auth Effect ---
  useEffect(() => {
    const initAuth = async () => {
      try {
        if (typeof __initial_auth_token !== 'undefined' && __initial_auth_token) {
          await signInWithCustomToken(auth, __initial_auth_token);
        } else {
          await signInAnonymously(auth);
        }
      } catch (error) {
        console.error("Auth error:", error);
      }
    };
    initAuth();
    const unsubscribe = onAuthStateChanged(auth, setUser);
    return () => unsubscribe();
  }, []);

  // --- Data Effect ---
  useEffect(() => {
    if (!user) return;
    // On utilise le chemin correct avec tes IDs
    const q = collection(db, 'artifacts', appId, 'users', user.uid, 'reservations');
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const loadedReservations = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      }));
      // Sort: Newest created first
      loadedReservations.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
      setReservations(loadedReservations);
      setLoading(false);
    }, (error) => {
      console.error("Firestore Error:", error);
      addNotification("Error de permisos. Revisa la consola.", "error");
      setLoading(false);
    });
    return () => unsubscribe();
  }, [user]);

  // --- Calculations ---
  const stats = useMemo(() => {
    let pending = 0;
    let interiorCount = 0;
    let exteriorCount = 0;

    // Filter mainly for TODAY's reservations for capacity
    const todayStr = new Date().toISOString().split('T')[0];

    reservations.forEach(r => {
      if (r.status === 'pending') pending++;
      
      // Capacity logic applies only to confirmed reservations for TODAY
      if (r.status === 'confirmed' && r.date === todayStr) {
        if (r.zone === 'interior') interiorCount += parseInt(r.pax || 0);
        if (r.zone === 'exterior') exteriorCount += parseInt(r.pax || 0);
      }
    });

    return {
      pending,
      interiorCount,
      exteriorCount,
      interiorPercent: Math.min((interiorCount / CAPACITY_INTERIOR) * 100, 100),
      exteriorPercent: Math.min((exteriorCount / CAPACITY_EXTERIOR) * 100, 100)
    };
  }, [reservations]);

  // --- Validation Logic ---
  const validateSchedule = (dateStr, timeStr) => {
    if (!dateStr || !timeStr) return { valid: false, error: "Faltan datos" };

    const dateObj = new Date(dateStr);
    const dayOfWeek = dateObj.getDay(); // 0=Sun, 1=Mon, 2=Tue...

    // 1. Check Tuesday (2)
    if (dayOfWeek === 2) {
      return { valid: false, error: "⛔ El restaurante cierra los martes." };
    }

    // 2. Check Time Ranges
    const [hours, minutes] = timeStr.split(':').map(Number);
    const timeInMins = hours * 60 + minutes;

    // Range 1: 12:00 (720) to 15:45 (945)
    const isLunch = timeInMins >= 720 && timeInMins <= 945;
    
    // Range 2: 20:00 (1200) to 23:00 (1380)
    const isDinner = timeInMins >= 1200 && timeInMins <= 1380;

    if (!isLunch && !isDinner) {
      return { 
        valid: false, 
        error: "⛔ Horario no válido. Cocina abierta: 12:00-15:45 y 20:00-23:00." 
      };
    }

    return { valid: true, error: "" };
  };

  // Check validity whenever date or time changes
  useEffect(() => {
    if (showForm) {
      const check = validateSchedule(newDate, newTime);
      setFormError(check.valid ? '' : check.error);
    }
  }, [newDate, newTime, showForm]);


  // --- Actions ---
  const handleAddReservation = async (e) => {
    e.preventDefault();
    if (!user) return;

    // Final Validation check
    const check = validateSchedule(newDate, newTime);
    if (!check.valid) {
      addNotification(check.error, 'error');
      return;
    }

    const paxNum = parseInt(newPax);
    const isLargeGroup = paxNum > 10;
    const initialStatus = isLargeGroup ? 'pending' : 'confirmed';

    try {
      await addDoc(collection(db, 'artifacts', appId, 'users', user.uid, 'reservations'), {
        name: newName,
        pax: paxNum,
        time: newTime,
        date: newDate,
        zone: newZone,
        status: initialStatus,
        createdAt: serverTimestamp(),
      });

      const zoneLabel = newZone === 'interior' ? 'Interior' : 'Exterior';
      const msg = isLargeGroup 
        ? `⚠️ Alerta: Grupo grande (${paxNum}) pendiente de confirmar.` 
        : `✅ Reserva confirmada para ${newName}.`;
      
      addNotification(msg, isLargeGroup ? 'warning' : 'success');

      // Reset
      setNewName('');
      setNewPax(2);
      setShowForm(false);
    } catch (err) {
      console.error("Error adding:", err);
      addNotification("Error de conexión (Permisos)", 'error');
    }
  };

  const confirmReservation = async (id, name) => {
    if (!user) return;
    try {
      const ref = doc(db, 'artifacts', appId, 'users', user.uid, 'reservations', id);
      await updateDoc(ref, { status: 'confirmed' });
      addNotification(`Grupo de ${name} confirmado.`, 'success');
    } catch (err) {
      console.error("Error confirming:", err);
    }
  };

  const deleteReservation = async (id) => {
    if (!user && !window.confirm("¿Borrar?")) return;
    try {
      await deleteDoc(doc(db, 'artifacts', appId, 'users', user.uid, 'reservations', id));
    } catch (err) { console.error(err); }
  };

  const addNotification = (text, type) => {
    const id = Date.now();
    setNotifications(prev => [{id, text, type}, ...prev]);
    setTimeout(() => setNotifications(prev => prev.filter(n => n.id !== id)), 4000);
  };

  // --- Components ---
  const CapacityBar = ({ current, max, label, icon: Icon, colorClass }) => {
    const percent = Math.min((current / max) * 100, 100);
    const isFull = percent >= 100;
    
    return (
      <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-200">
        <div className="flex justify-between items-center mb-2">
          <div className="flex items-center gap-2">
            <div className={`p-1.5 rounded-lg ${colorClass} bg-opacity-10 text-current`}>
              <Icon size={16} />
            </div>
            <span className="font-semibold text-slate-700">{label}</span>
          </div>
          <span className={`text-sm font-bold ${isFull ? 'text-red-500' : 'text-slate-500'}`}>
            {current} / {max}
          </span>
        </div>
        <div className="w-full bg-slate-100 rounded-full h-2.5 overflow-hidden">
          <div 
            className={`h-2.5 rounded-full transition-all duration-500 ${isFull ? 'bg-red-500' : 'bg-slate-800'}`} 
            style={{ width: `${percent}%` }}
          ></div>
        </div>
      </div>
    );
  };

  const formatDate = (dateStr) => {
    if (!dateStr) return '';
    const d = new Date(dateStr);
    return d.toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' });
  };

  if (loading) return <div className="min-h-screen flex items-center justify-center bg-slate-50"><Flame className="animate-pulse text-orange-500" size={48} /></div>;

  return (
    <div className="min-h-screen bg-slate-50 font-sans text-slate-800 pb-24">
      
      {/* --- Navbar --- */}
      <nav className="bg-slate-900 text-white sticky top-0 z-20 px-4 py-4 shadow-md flex justify-between items-center">
        <div className="flex items-center gap-3">
          <div className="bg-orange-500 p-1.5 rounded-lg">
            <Flame size={20} className="text-white" fill="white" />
          </div>
          <div>
            <h1 className="font-bold text-lg leading-tight tracking-wide">BAMBOO BRASA</h1>
            <p className="text-[10px] text-slate-400 uppercase tracking-widest font-semibold">Gestión de Reservas</p>
          </div>
        </div>
        <div className="relative">
          <Bell className="text-slate-400" />
          {stats.pending > 0 && (
            <span className="absolute -top-1 -right-1 bg-red-500 text-white text-[10px] font-bold w-4 h-4 flex items-center justify-center rounded-full animate-bounce">
              {stats.pending}
            </span>
          )}
        </div>
      </nav>

      {/* --- Toasts --- */}
      <div className="fixed top-20 right-4 z-50 flex flex-col gap-2 pointer-events-none">
        {notifications.map(n => (
          <div key={n.id} className={`pointer-events-auto shadow-xl rounded-lg p-3 max-w-xs flex items-center gap-3 border-l-4 bg-white ${n.type === 'error' ? 'border-red-500 text-red-800' : n.type === 'warning' ? 'border-amber-500 text-amber-800' : 'border-green-500 text-slate-800'}`}>
            <span className="text-sm font-medium">{n.text}</span>
          </div>
        ))}
      </div>

      <main className="max-w-2xl mx-auto p-4 space-y-6">
        
        {/* --- Capacity Dashboard (TODAY ONLY) --- */}
        <div className="flex items-center justify-between px-1">
            <h2 className="text-xs font-bold text-slate-400 uppercase tracking-wider">Aforo Hoy ({new Date().toLocaleDateString()})</h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <CapacityBar 
            current={stats.interiorCount} 
            max={CAPACITY_INTERIOR} 
            label="Sala Interior" 
            icon={Home} 
            colorClass="text-indigo-600 bg-indigo-600"
          />
          <CapacityBar 
            current={stats.exteriorCount} 
            max={CAPACITY_EXTERIOR} 
            label="Terraza Exterior" 
            icon={Sun} 
            colorClass="text-orange-500 bg-orange-500"
          />
        </div>

        {/* --- Pending Alert --- */}
        {stats.pending > 0 && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-start gap-3 shadow-sm">
            <AlertTriangle className="text-amber-600 shrink-0 mt-0.5" size={24} />
            <div className="flex-1">
              <h3 className="font-bold text-amber-900 text-sm">Confirmación Requerida</h3>
              <p className="text-amber-800 text-sm mt-1">
                Hay <strong>{stats.pending} grupo(s) grandes</strong> esperando aprobación.
              </p>
            </div>
          </div>
        )}

        {/* --- List --- */}
        <div>
          <h2 className="text-slate-800 font-bold text-lg mb-3 flex items-center gap-2">
            <Calendar size={18} className="text-slate-400"/>
            Todas las Reservas
          </h2>

          <div className="space-y-3">
            {reservations.length === 0 ? (
              <div className="text-center py-8 text-slate-400 bg-white rounded-xl border border-dashed">
                Sin reservas registradas
              </div>
            ) : (
              reservations.map((res) => (
                <div 
                  key={res.id} 
                  className={`bg-white rounded-xl p-4 shadow-sm border relative overflow-hidden ${
                    res.status === 'pending' ? 'border-amber-400 bg-amber-50/30' : 'border-slate-100'
                  }`}
                >
                  <div className={`absolute left-0 top-0 bottom-0 w-1 ${res.status === 'confirmed' ? 'bg-green-500' : 'bg-amber-500'}`} />

                  <div className="flex justify-between items-start pl-2">
                    <div>
                      <div className="flex items-center gap-2 mb-1">
                         <h3 className="font-bold text-slate-800 text-lg leading-none">{res.name}</h3>
                         <span className="text-xs bg-slate-100 text-slate-500 px-1.5 py-0.5 rounded font-mono uppercase">
                           {formatDate(res.date)}
                         </span>
                      </div>
                      
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1 text-sm text-slate-500">
                        <span className="flex items-center gap-1">
                          <Users size={14} /> {res.pax} pax
                        </span>
                        <span className="flex items-center gap-1">
                          <Clock size={14} /> {res.time}
                        </span>
                        <span className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${res.zone === 'exterior' ? 'bg-orange-100 text-orange-700' : 'bg-indigo-100 text-indigo-700'}`}>
                          {res.zone === 'exterior' ? <Sun size={10}/> : <Home size={10}/>}
                          {res.zone === 'exterior' ? 'Terraza' : 'Sala'}
                        </span>
                      </div>
                    </div>

                    {res.status === 'confirmed' ? (
                       <button onClick={() => deleteReservation(res.id)} className="text-slate-300 hover:text-red-500 p-1">
                         <Trash2 size={16} />
                       </button>
                    ) : (
                      <span className="bg-amber-100 text-amber-700 text-xs font-bold px-2 py-1 rounded">PENDIENTE</span>
                    )}
                  </div>

                  {res.status === 'pending' && (
                    <div className="mt-3 pl-2 flex gap-2">
                      <button 
                        onClick={() => confirmReservation(res.id, res.name)}
                        className="flex-1 bg-slate-900 text-white text-sm font-medium py-2 rounded-lg hover:bg-black flex items-center justify-center gap-2 transition-colors"
                      >
                        <CheckCircle size={16} /> Confirmar
                      </button>
                      <button 
                         onClick={() => deleteReservation(res.id)}
                         className="px-3 bg-white border border-slate-200 text-slate-400 hover:text-red-500 rounded-lg"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </main>

      {/* --- FAB --- */}
      <button 
        onClick={() => setShowForm(true)}
        className="fixed bottom-6 right-6 bg-orange-600 hover:bg-orange-700 text-white rounded-full p-4 shadow-xl flex items-center gap-2 pr-6 z-40 transition-transform active:scale-95"
      >
        <PlusCircle size={24} />
        <span className="font-bold">Reservar</span>
      </button>

      {/* --- Modal Form --- */}
      {showForm && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-end sm:items-center justify-center p-4 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl overflow-hidden animate-in slide-in-from-bottom-10">
            <div className="p-4 bg-slate-50 border-b flex justify-between items-center">
              <h3 className="font-bold text-slate-800">Nueva Reserva</h3>
              <button onClick={() => setShowForm(false)} className="text-slate-400 hover:text-black">
                <X size={20} />
              </button>
            </div>
            
            <form onSubmit={handleAddReservation} className="p-5 space-y-4">
              {/* Zone Selector */}
              <div className="grid grid-cols-2 gap-3 p-1 bg-slate-100 rounded-xl">
                <button
                  type="button"
                  onClick={() => setNewZone('interior')}
                  className={`py-2 rounded-lg text-sm font-bold flex items-center justify-center gap-2 transition-all ${newZone === 'interior' ? 'bg-white shadow text-indigo-600' : 'text-slate-400'}`}
                >
                  <Home size={16} /> Sala
                </button>
                <button
                  type="button"
                  onClick={() => setNewZone('exterior')}
                  className={`py-2 rounded-lg text-sm font-bold flex items-center justify-center gap-2 transition-all ${newZone === 'exterior' ? 'bg-white shadow text-orange-500' : 'text-slate-400'}`}
                >
                  <Sun size={16} /> Terraza
                </button>
              </div>

              {/* Date & Time */}
              <div className="grid grid-cols-2 gap-4">
                 <div>
                    <label className="text-xs font-bold text-slate-500 uppercase">Fecha</label>
                    <input 
                      type="date" 
                      required 
                      value={newDate}
                      onChange={e => setNewDate(e.target.value)}
                      className="w-full mt-1 px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-orange-200"
                    />
                 </div>
                 <div>
                    <label className="text-xs font-bold text-slate-500 uppercase">Hora</label>
                    <input 
                      type="time" 
                      required 
                      value={newTime}
                      onChange={e => setNewTime(e.target.value)}
                      className="w-full mt-1 px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-orange-200"
                    />
                 </div>
              </div>

              {/* Error Message Display */}
              {formError && (
                <div className="flex items-start gap-2 text-xs text-red-600 bg-red-50 p-2 rounded-lg border border-red-100">
                  <AlertCircle size={14} className="mt-0.5 shrink-0" />
                  {formError}
                </div>
              )}

              {/* Name & Pax */}
              <div>
                <label className="text-xs font-bold text-slate-500 uppercase">Nombre</label>
                <input 
                  type="text" required value={newName}
                  onChange={e => setNewName(e.target.value)}
                  placeholder="Nombre del cliente"
                  className="w-full mt-1 px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-lg focus:ring-2 focus:ring-orange-200 outline-none"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-500 uppercase">Personas</label>
                <input 
                  type="number" required min="1" max="100" value={newPax}
                  onChange={e => setNewPax(e.target.value)}
                  className="w-full mt-1 px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-lg focus:ring-2 focus:ring-orange-200 outline-none"
                />
              </div>

              <div className="pt-2">
                <button 
                  type="submit" 
                  disabled={!!formError}
                  className={`w-full font-bold py-3.5 rounded-xl transition-colors ${!!formError ? 'bg-slate-300 text-slate-500 cursor-not-allowed' : 'bg-slate-900 text-white hover:bg-black'}`}
                >
                  Confirmar Reserva
                </button>
                {parseInt(newPax) > 10 && !formError && (
                   <p className="text-center text-xs text-amber-600 mt-2 font-medium">
                     ⚠️ Se marcará como pendiente por ser grupo grande
                   </p>
                )}
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}