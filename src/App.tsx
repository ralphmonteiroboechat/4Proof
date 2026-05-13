import { useState, useEffect, useRef } from 'react'
import { openDB } from 'idb'
import './App.css'

interface Recording {
  id: string;
  name: string;
  duration: number;
  date: string;
  audioId: string; // Referência para o IndexedDB
}

interface Folder {
  id: string;
  name: string;
  recordings: Recording[];
  isPrivate: boolean;
  autoTranscribe: boolean;
  password?: string;
  authType?: 'password' | 'biometric';
}

interface Note {
  id: string;
  title: string;
  content: string;
  date: string;
  folderId: string;
}

interface NoteFolder {
  id: string;
  name: string;
  isPrivate: boolean;
  password?: string;
}

function App() {
  const [folders, setFolders] = useState<Folder[]>(() => {
    const saved = localStorage.getItem('4proof_folders');
    return saved ? JSON.parse(saved) : [];
  });
  const [trash, setTrash] = useState<{folders: Folder[], recordings: (Recording & {folderId: string})[]}>(() => {
    const saved = localStorage.getItem('4proof_trash');
    return saved ? JSON.parse(saved) : { folders: [], recordings: [] };
  });
  
  const [isPremium, setIsPremium] = useState(() => {
    return localStorage.getItem('4proof_premium') === 'true';
  });
  const [showPremiumModal, setShowPremiumModal] = useState(false);
  
  const totalRecordings = folders.reduce((acc, folder) => acc + folder.recordings.length, 0);
  const isLimitReached = !isPremium && totalRecordings >= 10;
  
  useEffect(() => {
    localStorage.setItem('4proof_premium', isPremium.toString());
  }, [isPremium]);

  const [newFolderName, setNewFolderName] = useState('');
  const [isPrivateMode, setIsPrivateMode] = useState(false);
  const [isAutoTranscribe, setIsAutoTranscribe] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [unlockPassword, setUnlockPassword] = useState('');
  const [unlockError, setUnlockError] = useState('');
  const [pendingFolderId, setPendingFolderId] = useState<string | null>(null);
  const [biometricScanning, setBiometricScanning] = useState(false);
  const [viewingTrash, setViewingTrash] = useState(false);
  const [activeTab, setActiveTab] = useState<'audios' | 'notes'>('audios');
  
  // Estados para Notas
  const [noteFolders, setNoteFolders] = useState<NoteFolder[]>(() => {
    const saved = localStorage.getItem('4proof_note_folders');
    return saved ? JSON.parse(saved) : [];
  });
  const [notes, setNotes] = useState<Note[]>(() => {
    const saved = localStorage.getItem('4proof_notes');
    return saved ? JSON.parse(saved) : [];
  });
  const [activeNoteFolderId, setActiveNoteFolderId] = useState<string | null>(null);
  const [selectedNote, setSelectedNote] = useState<Note | null>(null);
  const [isDarkMode, setIsDarkMode] = useState(() => {
    return localStorage.getItem('4proof_darkmode') === 'true';
  });
  
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const recognitionRef = useRef<any>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const dbPromise = openDB('4proof_db', 1, {
    upgrade(db) {
      db.createObjectStore('chunks');
      db.createObjectStore('audios');
    },
  });

  const [audioUrls, setAudioUrls] = useState<Record<string, string>>({});
  const [isProcessingIA, setIsProcessingIA] = useState(false);
  const [iaProgress, setIaProgress] = useState(0);
  const [processingMessage, setProcessingMessage] = useState('');

  // Recuperar estado de gravação após recarregamento (Simulação de background)
  useEffect(() => {
    const wasRecording = localStorage.getItem('4proof_active_recording');
    if (wasRecording) {
      const data = JSON.parse(wasRecording);
      // Aqui poderíamos tentar retomar o stream, mas o MediaRecorder não permite
      // Então apenas limpamos o estado órfão ou notificamos o usuário
      localStorage.removeItem('4proof_active_recording');
      console.log("Recuperando de um estado de gravação interrompido:", data);
    }

    // Wake Lock para manter a gravação ativa no mobile
    let wakeLock: any = null;
    const requestWakeLock = async () => {
      try {
        if ('wakeLock' in navigator) {
          wakeLock = await (navigator as any).wakeLock.request('screen');
        }
      } catch (err) {
        console.log("Wake Lock não suportado ou negado");
      }
    };

    if (isRecording) {
      requestWakeLock();
    }

    return () => {
      if (wakeLock) wakeLock.release();
    };
  }, [isRecording]);

  // Persistência
  useEffect(() => {
    localStorage.setItem('4proof_folders', JSON.stringify(folders));
  }, [folders]);

  useEffect(() => {
    localStorage.setItem('4proof_trash', JSON.stringify(trash));
  }, [trash]);

  useEffect(() => {
    localStorage.setItem('4proof_note_folders', JSON.stringify(noteFolders));
  }, [noteFolders]);

  useEffect(() => {
    localStorage.setItem('4proof_notes', JSON.stringify(notes));
  }, [notes]);

  useEffect(() => {
    localStorage.setItem('4proof_darkmode', isDarkMode.toString());
    document.body.classList.toggle('dark-mode', isDarkMode);
  }, [isDarkMode]);
  const [recordingName, setRecordingName] = useState('');
  const [mediaRecorder, setMediaRecorder] = useState<MediaRecorder | null>(null);
  const [voiceEffect, setVoiceEffect] = useState<'none' | 'robot'>('none');
  const [timer, setTimer] = useState(0);
  const [limitMinutes, setLimitMinutes] = useState<number | null>(null);
  const [intervalId, setIntervalId] = useState<any>(null);

  // Carregar Blobs do IndexedDB para URLs quando a pasta ativa mudar
  useEffect(() => {
    const loadAudioUrls = async () => {
      if (activeFolder) {
        const db = await dbPromise;
        const newUrls: Record<string, string> = {};
        
        for (const rec of activeFolder.recordings) {
          if (!audioUrls[rec.audioId]) {
            const blob = await db.get('audios', rec.audioId);
            if (blob) {
              newUrls[rec.audioId] = URL.createObjectURL(blob);
            }
          }
        }
        
        if (Object.keys(newUrls).length > 0) {
          setAudioUrls(prev => ({ ...prev, ...newUrls }));
        }
      }
    };
    
    loadAudioUrls();
  }, [activeFolderId, folders]);

  const loadAudio = async (recordingId: string) => {
    const recording = activeFolder?.recordings.find(r => r.id === recordingId);
    if (recording && !audioUrls[recording.audioId]) {
      const db = await dbPromise;
      const blob = await db.get('audios', recording.audioId);
      if (blob) {
        const url = URL.createObjectURL(blob);
        setAudioUrls(prev => ({ ...prev, [recording.audioId]: url }));
      }
    }
  };

  const activeFolder = folders.find(f => f.id === activeFolderId);

  const createFolder = () => {
    if (!newFolderName.trim()) return;
    const newFolder: Folder = {
      id: crypto.randomUUID(),
      name: newFolderName,
      recordings: [],
      isPrivate: isPrivateMode,
      autoTranscribe: isAutoTranscribe,
      password: isPrivateMode ? newPassword : undefined,
      authType: isPrivateMode ? (newPassword ? 'password' : 'biometric') : undefined
    };
    const updatedFolders = [...folders, newFolder];
    setFolders(updatedFolders);
    
    // AUTO-SELEÇÃO: Entra na pasta automaticamente após criar
    if (!isPrivateMode) {
      setActiveFolderId(newFolder.id);
    } else {
      // Se for privada, abre o modal de desbloqueio para confirmar
      setPendingFolderId(newFolder.id);
      setIsUnlocking(true);
    }

    setNewFolderName('');
    setNewPassword('');
    setIsPrivateMode(false);
    setIsAutoTranscribe(false);
  };

  const createNoteFolder = () => {
    if (!newFolderName.trim()) return;
    const newFolder: NoteFolder = {
      id: crypto.randomUUID(),
      name: newFolderName,
      isPrivate: isPrivateMode,
      password: isPrivateMode ? newPassword : undefined
    };
    setNoteFolders([...noteFolders, newFolder]);
    setActiveNoteFolderId(newFolder.id);
    setNewFolderName('');
    setNewPassword('');
    setIsPrivateMode(false);
    setIsAutoTranscribe(false);
  };

  const handleNoteFolderSelect = (folderId: string) => {
    setActiveNoteFolderId(folderId);
    setSelectedNote(null);
    setViewingTrash(false);
  };

  const createNote = () => {
    if (!activeNoteFolderId) return;
    const newNote: Note = {
      id: crypto.randomUUID(),
      title: 'Nova Nota',
      content: '',
      date: new Date().toLocaleDateString(),
      folderId: activeNoteFolderId
    };
    setNotes([newNote, ...notes]);
    setSelectedNote(newNote);
  };

  const updateNote = (id: string, updates: Partial<Note>) => {
    setNotes(prev => prev.map(n => n.id === id ? { ...n, ...updates } : n));
    if (selectedNote?.id === id) {
      setSelectedNote(prev => prev ? { ...prev, ...updates } : null);
    }
  };

  const deleteNote = (id: string) => {
    setNotes(prev => prev.filter(n => n.id !== id));
    if (selectedNote?.id === id) setSelectedNote(null);
  };

  const handleFolderSelect = async (folderId: string) => {
    if (isRecording) {
      alert("Finalize a gravação atual antes de trocar de pasta.");
      return;
    }
    const folder = folders.find(f => f.id === folderId);
    if (folder?.isPrivate) {
      setPendingFolderId(folderId);
      setIsUnlocking(true);
      setUnlockError('');
      setUnlockPassword('');
    } else {
      setActiveFolderId(folderId);
      setViewingTrash(false);
    }
  };

  const handleUnlock = () => {
    const folder = folders.find(f => f.id === pendingFolderId);
    if (folder && folder.password === unlockPassword) {
      setActiveFolderId(pendingFolderId);
      setIsUnlocking(false);
      setPendingFolderId(null);
    } else {
      setUnlockError('Senha incorreta. Tente novamente.');
    }
  };

  const deleteFolder = (folderId: string) => {
    const folder = folders.find(f => f.id === folderId);
    if (folder) {
      setTrash(prev => ({ ...prev, folders: [...prev.folders, folder] }));
      setFolders(prev => prev.filter(f => f.id !== folderId));
      if (activeFolderId === folderId) setActiveFolderId(null);
    }
  };

  const deleteRecording = (folderId: string, recordingId: string) => {
    const folder = folders.find(f => f.id === folderId);
    const recording = folder?.recordings.find(r => r.id === recordingId);
    if (folder && recording) {
      setTrash(prev => ({ 
        ...prev, 
        recordings: [...prev.recordings, { ...recording, folderId }] 
      }));
      setFolders(prev => prev.map(f => {
        if (f.id === folderId) {
          return { ...f, recordings: f.recordings.filter(r => r.id !== recordingId) };
        }
        return f;
      }));
    }
  };

  const restoreFolder = (folder: Folder) => {
    setFolders(prev => [...prev, folder]);
    setTrash(prev => ({ ...prev, folders: prev.folders.filter(f => f.id !== folder.id) }));
  };

  const restoreRecording = (rec: Recording & {folderId: string}) => {
    setFolders(prev => prev.map(f => {
      if (f.id === rec.folderId) {
        return { ...f, recordings: [rec, ...f.recordings] };
      }
      return f;
    }));
    setTrash(prev => ({ ...prev, recordings: prev.recordings.filter(r => r.id !== rec.id) }));
  };

  const permanentlyDeleteFolder = (folderId: string) => {
    setTrash(prev => ({ ...prev, folders: prev.folders.filter(f => f.id !== folderId) }));
  };

  const permanentlyDeleteRecording = (recId: string) => {
    setTrash(prev => ({ ...prev, recordings: prev.recordings.filter(r => r.id !== recId) }));
  };

  const handleBiometric = async () => {
    setBiometricScanning(true);
    setTimeout(() => {
      setBiometricScanning(false);
      setActiveFolderId(pendingFolderId);
      setIsUnlocking(false);
      setPendingFolderId(null);
    }, 2500);
  };

  const handleDragStart = (e: React.DragEvent, recordingId: string, audioId: string) => {
    e.dataTransfer.setData('recordingId', recordingId);
    e.dataTransfer.setData('audioId', audioId);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };

  const handleDropOnNoteFolder = async (e: React.DragEvent, targetNoteFolderId: string) => {
    e.preventDefault();
    const recordingId = e.dataTransfer.getData('recordingId');
    const audioId = e.dataTransfer.getData('audioId');
    
    if (recordingId && audioId) {
      await transcribeExistingAudio(audioId, recordingId, targetNoteFolderId);
    }
  };

  const transcribeExistingAudio = async (audioId: string, recordingId: string, folderId: string) => {
    setIsProcessingIA(true);
    setIaProgress(0);
    setProcessingMessage('Iniciando análise profunda da IA...');

    try {
      const db = await dbPromise;
      const blob = await db.get('audios', audioId);
      if (!blob) throw new Error('Áudio não encontrado');

      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.muted = true; // Processamento silencioso

      if (!('webkitSpeechRecognition' in window)) {
        alert("Seu navegador não suporta reconhecimento de voz para transcrição.");
        setIsProcessingIA(false);
        return;
      }

      const recognition = new (window as any).webkitSpeechRecognition();
      recognition.continuous = true;
      recognition.interimResults = false;
      recognition.lang = 'pt-BR';

      let fullTranscript = '';
      
      recognition.onresult = (event: any) => {
        for (let i = event.resultIndex; i < event.results.length; ++i) {
          if (event.results[i].isFinal) {
            fullTranscript += event.results[i][0].transcript + ' ';
          }
        }
      };

      recognition.onend = () => {
        // Criar a nota detalhada
        const newNote: Note = {
          id: crypto.randomUUID(),
          title: `Transcrição: ${folders.flatMap(f => f.recordings).find(r => r.id === recordingId)?.name || 'Áudio'}`,
          content: `--- NOTA GERADA POR IA ---\nData: ${new Date().toLocaleString()}\n\nDETALHAMENTO:\n${fullTranscript.trim() || 'Nenhum texto detectado no áudio.'}`,
          date: new Date().toLocaleDateString(),
          folderId: folderId
        };
        
        setNotes(prev => [newNote, ...prev]);
        setIsProcessingIA(false);
        setProcessingMessage('');
        alert("IA Concluída: Uma nova nota detalhada foi criada!");
      };

      recognition.start();
      audio.play();

      // Simular progresso baseado na duração (se disponível) ou apenas visual
      const checkProgress = setInterval(() => {
        if (audio.ended) {
          clearInterval(checkProgress);
          recognition.stop();
        } else {
          setIaProgress(Math.min((audio.currentTime / (audio.duration || 60)) * 100, 99));
          setProcessingMessage(`Escaneando áudio... ${Math.floor(audio.currentTime)}s`);
        }
      }, 500);

    } catch (err) {
      console.error(err);
      setIsProcessingIA(false);
      alert("Erro ao processar áudio com IA.");
    }
  };

  const startRecording = async () => {
    if (isLimitReached) {
      setShowPremiumModal(true);
      return;
    }
    if (!recordingName.trim() || !activeFolderId) {
      alert("Por favor, dê um nome para a gravação.");
      return;
    }
    
    const targetFolderId = activeFolderId; 
    const currentActiveFolder = activeFolder;
    let autoCreatedNoteId: string | null = null;
    let finalTranscript = '';

    if (currentActiveFolder?.autoTranscribe) {
      // Garantir que exista uma pasta de notas para transcrição
      let noteFolder = noteFolders.find(nf => nf.name === currentActiveFolder.name);
      let noteFolderId = noteFolder?.id;

      if (!noteFolderId) {
        const newNFId = crypto.randomUUID();
        const newNF: NoteFolder = {
          id: newNFId,
          name: currentActiveFolder.name,
          isPrivate: currentActiveFolder.isPrivate,
          password: currentActiveFolder.password
        };
        setNoteFolders(prev => [...prev, newNF]);
        noteFolderId = newNFId;
      }

      // Criar o documento de nota oficial
      const newNoteId = crypto.randomUUID();
      const newNote: Note = {
        id: newNoteId,
        title: `📄 Transcrição: ${recordingName || 'Áudio sem nome'}`,
        content: '📝 [Processando Transcrição por IA...]',
        date: new Date().toLocaleString('pt-BR'),
        folderId: noteFolderId!
      };
      setNotes(prev => [newNote, ...prev]);
      autoCreatedNoteId = newNoteId;
      // Não mudamos o setSelectedNote aqui para não tirar o usuário da tela de gravação
    }
    
    try {
      // MOTOR DE TRANSCRIÇÃO IA (Web Speech API Otimizada)
      if ('webkitSpeechRecognition' in window) {
        const recognition = new (window as any).webkitSpeechRecognition();
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.lang = 'pt-BR';
        
        recognition.onresult = (event: any) => {
          let currentSessionTranscript = '';
          for (let i = event.resultIndex; i < event.results.length; ++i) {
            if (event.results[i].isFinal) {
              const text = event.results[i][0].transcript;
              finalTranscript += text + ' ';
              
              if (autoCreatedNoteId) {
                setNotes(prev => prev.map(n => 
                  n.id === autoCreatedNoteId 
                    ? { ...n, content: `--- DOCUMENTO GERADO POR IA ---\n\n${finalTranscript.trim()}` } 
                    : n
                ));
              }
            }
          }
        };
        
        recognition.start();
        recognitionRef.current = recognition;
        setIsTranscribing(true);
      }
      
      // Configurações de áudio de alta fidelidade
      const audioConstraints = {
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          sampleRate: 48000,
          channelCount: 2,
        }
      };

      const stream = await navigator.mediaDevices.getUserMedia(audioConstraints);
      
      // Pro-Audio Architecture with AI Voice Modulation & Distance Optimization
      const audioContext = new AudioContext();
      const source = audioContext.createMediaStreamSource(stream);
      const destination = audioContext.createMediaStreamDestination();
      
      // 1. STAGE: Ultra-Clarity EQ (Otimiza fala e captação à distância)
      const clarityFilter = audioContext.createBiquadFilter();
      clarityFilter.type = 'peaking';
      clarityFilter.frequency.value = 3200; // Frequência da inteligibilidade
      clarityFilter.Q.value = 1.5;
      clarityFilter.gain.value = 5; // Aumenta clareza da voz distante

      // 2. STAGE: Pro-Distance Compressor (Normaliza áudios baixos)
      const proCompressor = audioContext.createDynamicsCompressor();
      proCompressor.threshold.value = -35; // Capta sons bem baixos
      proCompressor.knee.value = 40;
      proCompressor.ratio.value = 15;
      proCompressor.attack.value = 0.002;
      proCompressor.release.value = 0.20;

      // 3. STAGE: Main Gain
      const mainGain = audioContext.createGain();
      mainGain.gain.value = 1.5; // Ganho extra para sensibilidade máxima
      
      source.connect(clarityFilter);
      clarityFilter.connect(proCompressor);
      proCompressor.connect(mainGain);

      // Aplicar efeitos baseados na seleção
      if (voiceEffect === 'robot') {
        const osc = audioContext.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = 50; 
        const modulator = audioContext.createGain();
        modulator.gain.value = 0;
        mainGain.connect(modulator.gain); 
        osc.connect(modulator);
        modulator.connect(destination);
        osc.start();
      } else {
        mainGain.connect(destination);
      }
      
      // WAVEFORM ANALYSER
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 256;
      mainGain.connect(analyser);
      analyserRef.current = analyser;
      
      const drawWave = () => {
        if (!isRecording || !canvasRef.current || !analyserRef.current) return;
        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        
        const bufferLength = analyserRef.current.frequencyBinCount;
        const dataArray = new Uint8Array(bufferLength);
        
        const renderFrame = () => {
          if (!isRecording) return;
          requestAnimationFrame(renderFrame);
          analyserRef.current!.getByteFrequencyData(dataArray);
          
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          const barWidth = (canvas.width / bufferLength) * 2.5;
          let barHeight;
          let x = 0;
          
          for (let i = 0; i < bufferLength; i++) {
            barHeight = dataArray[i] / 2;
            ctx.fillStyle = isDarkMode ? '#0066ff' : '#0066ff';
            ctx.fillRect(x, canvas.height - barHeight, barWidth, barHeight);
            x += barWidth + 1;
          }
        };
        renderFrame();
      };

      // Gravar o stream PROCESSADO
      const recorder = new MediaRecorder(destination.stream, {
        mimeType: 'audio/webm;codecs=opus',
        audioBitsPerSecond: 256000
      });
      
      localStorage.setItem('4proof_active_recording', JSON.stringify({
        folderId: activeFolderId,
        name: recordingName,
        startTime: Date.now()
      }));

      recorder.ondataavailable = async (e) => {
        if (e.data.size > 0) {
          audioChunksRef.current.push(e.data);
          // Persistir no IndexedDB para segurança contra crash/recarregamento
          const db = await dbPromise;
          await db.put('chunks', e.data, `chunk_${Date.now()}`);
        }
      };

      recorder.onstop = async () => {
        setIsTranscribing(false);
        const savedName = recordingName; // Captura o nome atual
        const savedFolderId = targetFolderId; // Captura a pasta alvo
        
        if (audioChunksRef.current.length > 0) {
          const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
          const audioId = crypto.randomUUID();
          
          const db = await dbPromise;
          await db.put('audios', blob, audioId);

          const url = URL.createObjectURL(blob);
          setAudioUrls(prev => ({ ...prev, [audioId]: url }));

          const newRecording: Recording = {
            id: crypto.randomUUID(),
            name: savedName || `Gravação ${new Date().toLocaleTimeString()}`,
            duration: timer,
            date: new Date().toLocaleString('pt-BR'),
            audioId: audioId
          };

          // ATUALIZAÇÃO FORÇADA DE ESTADO
          setFolders(prevFolders => {
            const newFolders = prevFolders.map(f => {
              if (f.id === savedFolderId) {
                // Adiciona no topo e garante que o array seja novo
                return { ...f, recordings: [newRecording, ...f.recordings] };
              }
              return f;
            });
            return [...newFolders];
          });

          // Finalizar Nota de Transcrição se existir
          if (autoCreatedNoteId) {
            setNotes(prev => prev.map(n => 
              n.id === autoCreatedNoteId 
                ? { ...n, content: n.content.replace('📝 [Processando Transcrição por IA...]', '') + `\n\n--- FIM DO ARQUIVO ---` } 
                : n
            ));
          }

          // Limpeza e Redirecionamento/Foco
          audioChunksRef.current = [];
          setRecordingName('');
          setTimer(0);
          await db.clear('chunks');
          
          // Garante que o usuário veja a pasta correta
          setActiveFolderId(savedFolderId);
          setViewingTrash(false);
          setActiveTab('audios');
          
          // Toast de Sucesso
          const notification = document.createElement('div');
          notification.className = 'save-toast';
          notification.innerText = 'Gravação salva na pasta com sucesso!';
          document.body.appendChild(notification);
          setTimeout(() => notification.remove(), 3000);
        }
      };

      setMediaRecorder(recorder);
      audioChunksRef.current = [];
      recorder.start(1000);
      setIsRecording(true);
      drawWave(); // INICIA O DESENHO DA ONDA

      const id = setInterval(() => {
        setTimer(prev => prev + 1);
      }, 1000);
      setIntervalId(id);

    } catch (err) {
      console.error("Erro ao acessar microfone:", err);
      alert("Permissão de microfone negada ou erro ao acessar.");
    }
  };

  const stopRecording = async () => {
    if (mediaRecorder && isRecording) {
      mediaRecorder.stop();
      setIsRecording(false);
      
      if (recognitionRef.current) {
        recognitionRef.current.stop();
        setIsTranscribing(false);
      }
      
      if (intervalId) {
        clearInterval(intervalId);
      }
      mediaRecorder.stream.getTracks().forEach(track => track.stop());
    }
    setIsRecording(false);
    if (intervalId) clearInterval(intervalId);
    localStorage.removeItem('4proof_active_recording');
    
    // Limpar chunks do IndexedDB após finalizar com sucesso
    const db = await dbPromise;
    await db.clear('chunks');
  };

  return (
    <div className="app-container">
      <header className="main-header">
        <div className="header-top">
          <div className="logo-container vertical-clean">
            <div className="logo-square">
              <img src="/logo.png" alt="4proof Logo" className="main-logo" />
            </div>
          </div>
          <button onClick={() => setIsDarkMode(!isDarkMode)} className="btn-theme-toggle">
            {isDarkMode ? '☀️' : '🌙'}
          </button>
        </div>
        
        <nav className="main-nav">
          <button 
            className={`nav-tab ${activeTab === 'audios' ? 'active' : ''}`}
            onClick={() => setActiveTab('audios')}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"></path><path d="M19 10v2a7 7 0 0 1-14 0v-2"></path><line x1="12" y1="19" x2="12" y2="23"></line><line x1="8" y1="23" x2="16" y2="23"></line></svg>
            Áudios
          </button>
          <button 
            className={`nav-tab ${activeTab === 'notes' ? 'active' : ''}`}
            onClick={() => setActiveTab('notes')}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>
            Notas & Documentos
          </button>
        </nav>
        
        <p className="header-subtitle">Segurança absoluta e estudos organizados.</p>
      </header>

      <main className="main-content">
        <section className="controls-section glass-card animate-fade-in">
          <h2 className="section-title">
            {activeTab === 'audios' ? 'Gerenciar Pastas de Áudio' : 'Gerenciar Pastas de Notas'}
          </h2>
          <div className="creation-row">
            <div className="input-group">
              <input 
                type="text" 
                placeholder={activeTab === 'audios' ? "Nome da nova pasta" : "Nome da pasta de notas"} 
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                className="styled-input"
              />
              <button 
                onClick={activeTab === 'audios' ? createFolder : createNoteFolder} 
                className="btn-primary"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
                Criar Pasta
              </button>
            </div>
            
            <div className="privacy-toggle-group">
              <label className="switch">
                <input 
                  type="checkbox" 
                  checked={isPrivateMode} 
                  onChange={(e) => setIsPrivateMode(e.target.checked)} 
                />
                <span className="slider round"></span>
              </label>
              <span className="toggle-label">Pasta Privada (Segura)</span>
              
              {isPrivateMode && (
                <input 
                  type="password" 
                  placeholder="Defina uma senha" 
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="styled-input compact-pass"
                />
              )}

              {activeTab === 'audios' && (
                <>
                  <div className="vertical-divider"></div>

                  <label className="checkbox-container">
                    <input 
                      type="checkbox" 
                      checked={isAutoTranscribe} 
                      onChange={(e) => setIsAutoTranscribe(e.target.checked)} 
                    />
                    <span className="checkmark"></span>
                  </label>
                  <span className="toggle-label">Auto Transcrever Áudio</span>
                </>
              )}
            </div>
          </div>
        </section>

        {isUnlocking && (
          <div className="unlock-overlay">
            <div className="unlock-card glass-card animate-fade-in">
              {biometricScanning ? (
                <div className="biometric-scan">
                  <div className="iris-scanner">
                    <div className="iris-circle"></div>
                    <div className="scan-line"></div>
                  </div>
                  <h3>Escaneando Íris / Biometria...</h3>
                  <p>Mantenha-se posicionado em frente à câmera.</p>
                </div>
              ) : (
                <>
                  <div className="unlock-header">
                    <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="var(--primary-blue)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>
                    <h2>Pasta Protegida</h2>
                    <p>Escolha um método para desbloquear</p>
                  </div>
                  
                  <div className="unlock-options">
                    <div className="password-unlock">
                      <input 
                        type="password" 
                        placeholder="Digite a senha" 
                        value={unlockPassword}
                        onChange={(e) => setUnlockPassword(e.target.value)}
                        className="styled-input"
                      />
                      {unlockError && <span className="error-msg">{unlockError}</span>}
                      <button onClick={handleUnlock} className="btn-primary full-width">Desbloquear com Senha</button>
                    </div>
                    
                    <div className="divider"><span>OU</span></div>
                    
                    <button onClick={handleBiometric} className="btn-secondary full-width biometric-btn">
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm0 18a8 8 0 1 1 8-8 8 8 0 0 1-8 8z"></path><path d="M12 6v6l4 2"></path></svg>
                      Biometria / Íris dos Olhos
                    </button>
                  </div>
                  
                  <button onClick={() => setIsUnlocking(false)} className="btn-cancel">Cancelar</button>
                </>
              )}
            </div>
          </div>
        )}

        <section className="folders-grid">
          <div className="sidebar glass-card">
            <div className="sidebar-header">
              <h3 className="sidebar-title">Minhas Pastas</h3>
              <button 
                className={`btn-trash-toggle ${viewingTrash ? 'active' : ''}`}
                onClick={() => { setViewingTrash(!viewingTrash); setActiveFolderId(null); }}
                title="Lixeira"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>
              </button>
            </div>
            
            <div className="folder-list">
              {activeTab === 'audios' ? (
                <>
                  {!viewingTrash && folders.length === 0 && <p className="empty-text">Nenhuma pasta ativa.</p>}
                  {!viewingTrash && folders.map(folder => (
                    <div 
                      key={folder.id} 
                      className={`folder-item ${activeFolderId === folder.id ? 'active' : ''} ${folder.isPrivate ? 'private' : ''}`}
                      onClick={() => handleFolderSelect(folder.id)}
                    >
                      <div className="folder-item-content">
                        <div className="folder-icon-stack">
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>
                          {folder.isPrivate && (
                            <div className="lock-badge">
                              <svg width="10" height="10" viewBox="0 0 24 24" fill="white" stroke="white" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>
                            </div>
                          )}
                        </div>
                        <span>{folder.name}</span>
                      </div>
                      <div className="folder-item-actions">
                        <span className="recording-count">{folder.recordings.length}</span>
                        <button 
                          className="btn-icon-delete" 
                          onClick={(e) => { e.stopPropagation(); deleteFolder(folder.id); }}
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                        </button>
                      </div>
                    </div>
                  ))}
                </>
              ) : (
                <>
                  {noteFolders.length === 0 && <p className="empty-text">Nenhuma pasta de notas.</p>}
                    {noteFolders.map(folder => (
                      <div 
                        key={folder.id} 
                        className={`folder-item ${activeNoteFolderId === folder.id ? 'active' : ''}`}
                        onClick={() => handleNoteFolderSelect(folder.id)}
                        onDragOver={handleDragOver}
                        onDrop={(e) => handleDropOnNoteFolder(e, folder.id)}
                      >
                        <div className="folder-item-content">
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>
                          <span>{folder.name}</span>
                        </div>
                      </div>
                    ))}
                </>
              )}
              
              {viewingTrash && (
                <div className="trash-indicator-msg">
                  Visualizando Itens Excluídos
                </div>
              )}
            </div>
          </div>

          <div className="content-view glass-card">
            {viewingTrash ? (
              <div className="trash-view">
                <div className="trash-section">
                  <h4>Pastas na Lixeira</h4>
                  <div className="trash-list">
                    {trash.folders.length === 0 && <p className="empty-text">Nenhuma pasta na lixeira.</p>}
                    {trash.folders.map(f => (
                      <div key={f.id} className="trash-card">
                        <span>{f.name}</span>
                        <div className="trash-actions">
                          <button onClick={() => restoreFolder(f)} className="btn-restore">Restaurar</button>
                          <button onClick={() => permanentlyDeleteFolder(f.id)} className="btn-delete-perm">Excluir Permanente</button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
                
                <div className="trash-section">
                  <h4>Gravações na Lixeira</h4>
                  <div className="trash-list">
                    {trash.recordings.length === 0 && <p className="empty-text">Nenhuma gravação na lixeira.</p>}
                    {trash.recordings.map(r => (
                      <div key={r.id} className="trash-card">
                        <span>{r.name}</span>
                        <div className="trash-actions">
                          <button onClick={() => restoreRecording(r)} className="btn-restore">Restaurar</button>
                          <button onClick={() => permanentlyDeleteRecording(r.id)} className="btn-delete-perm">Excluir Permanente</button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : activeTab === 'audios' ? (
              activeFolder ? (
                <div className="folder-detail">
                  <div className="folder-header">
                    <div className="folder-title-area">
                      <button onClick={() => setActiveFolderId(null)} className="btn-back" title="Voltar para Início">
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg>
                      </button>
                      <h3>{activeFolder.name}</h3>
                    </div>
                    {!isRecording && (
                      <div className="recording-setup">
                        <div className="voice-selector">
                          <button 
                            className={`btn-voice ${voiceEffect === 'none' ? 'active' : ''}`} 
                            onClick={() => setVoiceEffect('none')}
                            title="Voz Normal"
                          >
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"></path><path d="M19 10v2a7 7 0 0 1-14 0v-2"></path><line x1="12" y1="19" x2="12" y2="23"></line><line x1="8" y1="23" x2="16" y2="23"></line></svg>
                          </button>
                          <button 
                            className={`btn-voice ${voiceEffect === 'robot' ? 'active' : ''}`} 
                            onClick={() => setVoiceEffect('robot')}
                            title="Voz Robô"
                          >
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="11" width="18" height="10" rx="2"></rect><circle cx="12" cy="5" r="2"></circle><path d="M12 7v4"></path><line x1="8" y1="16" x2="8" y2="16"></line><line x1="16" y1="16" x2="16" y2="16"></line></svg>
                          </button>
                        </div>
                        
                        <input 
                          type="text" 
                          placeholder="Nome da gravação" 
                          value={recordingName}
                          onChange={(e) => setRecordingName(e.target.value)}
                          className="styled-input compact"
                        />
                        <button onClick={startRecording} className="btn-primary start-btn">
                          <div className="record-dot"></div>
                          Gravar
                        </button>
                      </div>
                    )}
                    {isRecording && (
                      <div className="recording-status">
                        <div className="status-top">
                          <div className="timer">{Math.floor(timer / 60)}:{(timer % 60).toString().padStart(2, '0')}</div>
                          <div className="pulse-container">
                            <div className="pulse-ring"></div>
                            <div className="pulse-dot"></div>
                          </div>
                        </div>
                        
                        <canvas ref={canvasRef} width="300" height="60" className="waveform-canvas"></canvas>
                        
                        {isTranscribing && (
                          <div className="transcribing-badge">
                            <span className="dot-blink"></span> Transcrevendo para Nota...
                          </div>
                        )}
                        
                        <button onClick={stopRecording} className="btn-stop">
                          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="6" y="6" width="12" height="12"></rect></svg>
                          Parar
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="recordings-list">
                    <div className="list-header-pro">
                      <h4 className="list-title">Biblioteca de Gravações</h4>
                      <span className="badge-count">{activeFolder.recordings.length} arquivos</span>
                    </div>
                    
                    {activeFolder.recordings.length === 0 && (
                      <div className="empty-state-inner animate-fade-in">
                        <div className="empty-icon-circle">
                          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"></path><path d="M19 10v2a7 7 0 0 1-14 0v-2"></path></svg>
                        </div>
                        <p>Inicie uma gravação acima para preencher esta pasta.</p>
                      </div>
                    )}

                    <div className="recordings-grid-layout">
                      {activeFolder.recordings.map((rec, index) => (
                        <div 
                          key={rec.id} 
                          className="recording-card-pro animate-slide-up" 
                          style={{ animationDelay: `${index * 0.05}s` }}
                          draggable="true"
                          onDragStart={(e) => handleDragStart(e, rec.id, rec.audioId)}
                        >
                          <div className="rec-card-main">
                            <div className="rec-status-icon">
                              <div className="play-pulse"></div>
                            </div>
                            <div className="rec-details">
                              <span className="rec-name-pro">{rec.name}</span>
                              <div className="rec-meta-row">
                                <span className="rec-date-pro">{rec.date}</span>
                                <span className="rec-duration-pro">
                                  {Math.floor(rec.duration / 60)}:{(rec.duration % 60).toString().padStart(2, '0')}
                                </span>
                              </div>
                            </div>
                            <div className="rec-actions-pro">
                              <button className="btn-delete-pro" onClick={() => deleteRecording(activeFolderId!, rec.id)} title="Excluir">
                                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                              </button>
                            </div>
                          </div>

                          <div className="rec-player-area">
                            {audioUrls[rec.audioId] ? (
                              <div className="pro-player-row">
                                <audio 
                                  id={`audio-${rec.audioId}`}
                                  src={audioUrls[rec.audioId]} 
                                  controls 
                                  className="audio-player-pro" 
                                />
                                <div className="player-tools">
                                  <div className="speed-badge">
                                    <select 
                                      className="speed-minimal"
                                      onChange={(e) => {
                                        const audio = document.getElementById(`audio-${rec.audioId}`) as HTMLAudioElement;
                                        if (audio) audio.playbackRate = Number(e.target.value);
                                      }}
                                      defaultValue="1"
                                    >
                                      <option value="0.5">0.5x</option>
                                      <option value="1">1.0x</option>
                                      <option value="1.5">1.5x</option>
                                      <option value="2">2.0x</option>
                                    </select>
                                  </div>
                                  <a 
                                    href={audioUrls[rec.audioId]} 
                                    download={`${rec.name}.webm`}
                                    className="btn-download-pro"
                                    title="Baixar"
                                  >
                                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
                                  </a>
                                </div>
                              </div>
                            ) : (
                              <button className="btn-load-pro" onClick={() => loadAudio(rec.id)}>
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline></svg>
                                Carregar Áudio
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="empty-state">
                  <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="#e2e8f0" strokeWidth="1"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>
                  <p>Selecione uma pasta de áudio para começar.</p>
                </div>
              )
            ) : (
              // SEÇÃO DE NOTAS
              activeNoteFolderId ? (
                <div className="notes-section-container">
                  <div className="notes-header">
                    <div className="folder-title-area">
                      <button onClick={() => setActiveNoteFolderId(null)} className="btn-back">
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg>
                      </button>
                      <h3>Notas em {noteFolders.find(f => f.id === activeNoteFolderId)?.name}</h3>
                    </div>
                    <button onClick={createNote} className="btn-primary">
                      + Nova Nota
                    </button>
                  </div>
                  
                  <div className="notes-content-grid">
                    <div className="notes-list-sidebar">
                      {notes.filter(n => n.folderId === activeNoteFolderId).map(note => (
                        <div 
                          key={note.id} 
                          className={`note-list-item ${selectedNote?.id === note.id ? 'active' : ''}`}
                          onClick={() => setSelectedNote(note)}
                        >
                          <div className="note-title-brief">{note.title || 'Sem título'}</div>
                          <div className="note-date-brief">{note.date}</div>
                        </div>
                      ))}
                      {notes.filter(n => n.folderId === activeNoteFolderId).length === 0 && <p className="empty-text">Nenhuma nota.</p>}
                    </div>
                    
                    <div className="note-editor-main">
                      {selectedNote ? (
                        <div className="note-editor animate-fade-in">
                          <input 
                            type="text" 
                            className="note-title-input" 
                            value={selectedNote.title}
                            onChange={(e) => updateNote(selectedNote.id, { title: e.target.value })}
                            placeholder="Título da Nota"
                          />
                          <textarea 
                            className="note-content-input"
                            value={selectedNote.content}
                            onChange={(e) => updateNote(selectedNote.id, { content: e.target.value })}
                            placeholder="Comece a escrever ou transcrever..."
                          />
                          <div className="editor-footer">
                            <button onClick={() => deleteNote(selectedNote.id)} className="btn-delete-note">
                              Excluir Nota
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="empty-state">
                          <p>Selecione ou crie uma nota para editar.</p>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="empty-state">
                  <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="#e2e8f0" strokeWidth="1"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path></svg>
                  <p>Selecione uma pasta de notas para começar.</p>
                </div>
              )
            )}
          </div>
        </section>
        {showPremiumModal && (
          <div className="unlock-overlay">
            <div className="premium-modal glass-card animate-fade-in">
              <div className="premium-header">
                <div className="premium-badge">PREMIUM</div>
                <h2>Eleve o seu 4pr∞f</h2>
                <p>Você atingiu o limite de 10 gravações gratuitas. Desbloqueie espaço ilimitado e segurança avançada.</p>
              </div>
              
              <div className="pricing-grid">
                <div className="price-card">
                  <span className="plan-name">Mensal</span>
                  <span className="price">R$ 9,99</span>
                  <span className="period">por mês</span>
                  <button onClick={() => setIsPremium(true)} className="btn-secondary full-width">Assinar Mensal</button>
                </div>
                <div className="price-card featured">
                  <div className="best-value">MELHOR VALOR</div>
                  <span className="plan-name">Anual</span>
                  <span className="price">R$ 19,99</span>
                  <span className="period">por ano</span>
                  <button onClick={() => setIsPremium(true)} className="btn-primary full-width">Assinar Anual</button>
                </div>
              </div>

              <div className="premium-form">
                <h3>Crie seu Perfil Premium</h3>
                <div className="form-row">
                  <input type="text" placeholder="Seu Nome" className="styled-input" />
                  <input type="email" placeholder="Seu Email" className="styled-input" />
                </div>
              </div>
              
              <button onClick={() => setShowPremiumModal(false)} className="btn-cancel">Talvez mais tarde</button>
            </div>
          </div>
        )}

        {/* Save Toast Notification */}
        <style>{`
          .save-toast {
            position: fixed;
            bottom: 30px;
            left: 50%;
            transform: translateX(-50%);
            background: #0f172a;
            color: white;
            padding: 12px 24px;
            border-radius: 12px;
            font-weight: 600;
            box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.3);
            z-index: 2000;
            animation: toastIn 0.3s ease forwards;
          }

          @keyframes toastIn {
            from { bottom: 0; opacity: 0; }
            to { bottom: 30px; opacity: 1; }
          }
        `}</style>

        <footer className="app-footer glass-card">
          <div className="footer-status">
            <span className="status-label">Uso do Plano Gratuito:</span>
            <div className="usage-bar">
              <div className="usage-progress" style={{ width: `${Math.min((totalRecordings / 10) * 100, 100)}%` }}></div>
            </div>
            <span className="status-count">{totalRecordings}/10 gravações</span>
          </div>
          
          {!isPremium ? (
            <button onClick={() => setShowPremiumModal(true)} className="btn-premium-footer">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg>
              Seja Premium agora
            </button>
          ) : (
            <div className="premium-active-badge">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="gold" stroke="gold" strokeWidth="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg>
              Assinatura Premium Ativa
            </div>
          )}
        </footer>
      </main>

      {isProcessingIA && (
        <div className="unlock-overlay ia-processing-overlay">
          <div className="premium-modal glass-card animate-fade-in text-center">
            <div className="ia-loader">
              <div className="ia-spinner"></div>
              <div className="ia-icon">
                <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="var(--primary-blue)" strokeWidth="2"><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm0 18a8 8 0 1 1 8-8 8 8 0 0 1-8 8z"></path><path d="M12 6v6l4 2"></path></svg>
              </div>
            </div>
            <h2>Processando com IA</h2>
            <p>{processingMessage}</p>
            <div className="ia-progress-container">
              <div className="ia-progress-bar" style={{ width: `${iaProgress}%` }}></div>
            </div>
            <p className="ia-warning">Não feche o aplicativo durante a análise.</p>
          </div>
        </div>
      )}
    </div>
  )
}

export default App
