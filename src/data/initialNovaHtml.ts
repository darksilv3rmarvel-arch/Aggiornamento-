export const INITIAL_NOVA_PROTOTYPE_HTML = `<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#101522">
<title>NOVA AI</title>

<style>
*{box-sizing:border-box}
body{margin:0;background:#101522;color:#edf1fa;
font-family:Arial,sans-serif}
header{text-align:center;padding:22px;background:#192235}
.logo{font-size:45px}
h1{margin:5px;font-size:26px;letter-spacing:3px}
.sub{color:#9baac4;font-size:12px}
main{max-width:650px;margin:auto;padding:14px}
nav{display:flex;gap:7px;overflow-x:auto;padding:5px 0 14px}
nav button{white-space:nowrap;background:#27344c}
button{border:0;border-radius:9px;padding:11px 14px;
background:#586ce2;color:white;cursor:pointer}
button:disabled{opacity:.5}
input,textarea,select{
width:100%;padding:12px;margin:6px 0;
background:#101a2b;color:white;border:1px solid #39465f;
border-radius:9px;font:inherit
}
textarea{min-height:100px;resize:vertical}
.panel{background:#1b2639;padding:15px;
border-radius:13px;margin-bottom:13px}
h3{margin-top:0}
.small{font-size:12px;color:#aab8ce}
.page{display:none}
.page.active{display:block}
#chat{height:310px;overflow:auto;background:#111b2b;
padding:10px;border-radius:10px}
.msg{padding:11px;margin:8px 0;border-radius:10px;
white-space:pre-wrap;overflow-wrap:anywhere}
.me{background:#354c92;margin-left:12%}
.bot{background:#293951;margin-right:8%}
.actions{display:flex;gap:7px;flex-wrap:wrap}
.actions button{flex:1}
pre{white-space:pre-wrap;overflow-wrap:anywhere}
img.preview{max-width:100%;border-radius:10px;margin-top:10px}
.status{color:#82d8ae;font-size:12px}
</style>
</head>

<body>

<header>
<div class="logo">🧠</div>
<h1>NOVA</h1>
<div class="sub">PERSONAL ARTIFICIAL INTELLIGENCE</div>
<p class="status" id="status">● Nucleo locale attivo</p>
</header>

<main>

<nav>
<button onclick="showPage('home')">Home</button>
<button onclick="showPage('chatpage')">Chat</button>
<button onclick="showPage('codepage')">Codice</button>
<button onclick="showPage('photopage')">Foto</button>
<button onclick="showPage('projectpage')">Progetti</button>
<button onclick="showPage('memorypage')">Memoria</button>
</nav>

<!-- HOME -->

<section id="home" class="page active">
<div class="panel">
<h3>Benvenuto nel mio nucleo</h3>
<p>Io sono NOVA.</p>
<p>Questa è la mia prima versione. La mia identità
e la mia memoria sono conservate nel tuo dispositivo.</p>
</div>

<div class="panel">
<h3>Le mie capacità</h3>
<p>✓ Memoria personale locale</p>
<p>✓ Esportazione e importazione</p>
<p>✓ Laboratorio di codice offline</p>
<p>✓ Organizzazione dei progetti</p>
<p>◷ Collegamento al modello AI online</p>
<p>◷ Elaborazione fotografica AI</p>
<p>◷ Sincronizzazione cloud</p>
</div>
</section>

<!-- CHAT -->

<section id="chatpage" class="page">
<div class="panel">
<h3>Conversazione con NOVA</h3>
<div id="chat"></div>
<input id="message" placeholder="Scrivi a NOVA..."
onkeydown="if(event.key==='Enter')send()">
<div class="actions">
<button onclick="send()">Invia</button>
<button onclick="voice()">🎙 Voce</button>
</div>
<p class="small">La chat AI online sarà attivata quando
collegheremo il modello e il server.</p>
</div>

<div class="panel">
<h3>Collegamento AI</h3>
<input id="endpoint" placeholder="Indirizzo del server AI">
<button onclick="saveEndpoint()">Salva collegamento</button>
<p class="small">Non inserire chiavi API personali qui.
Le credenziali dovranno rimanere sul server protetto.</p>
</div>
</section>

<!-- CODICE -->

<section id="codepage" class="page">
<div class="panel">
<h3>Laboratorio di programmazione</h3>
<p class="small">Puoi lavorare anche offline.
Il codice viene salvato automaticamente.</p>

<input id="filename" value="mio_progetto.html"
placeholder="Nome file">

<select id="language">
<option>HTML</option>
<option>JavaScript</option>
<option>CSS</option>
<option>Python</option>
<option>JSON</option>
</select>

<textarea id="editor" style="min-height:300px"
placeholder="Scrivi o modifica il tuo codice..."></textarea>

<div class="actions">
<button onclick="saveCode()">Salva</button>
<button onclick="downloadCode()">Esporta codice</button>
</div>
<p id="codeStatus" class="small"></p>
</div>
</section>

<!-- FOTO -->

<section id="photopage" class="page">
<div class="panel">
<h3>Laboratorio fotografico</h3>
<p>Carica una fotografia per preparare il lavoro.</p>
<input type="file" id="photo" accept="image/*"
onchange="previewPhoto(event)">
<div id="photoPreview"></div>
<textarea id="photoRequest"
placeholder="Descrivi le modifiche che vuoi applicare..."></textarea>
<button onclick="savePhotoRequest()">Salva richiesta</button>
<p class="small">Il motore di modifica fotografica AI
sarà collegato in una fase successiva.</p>
</div>
</section>

<!-- PROGETTI -->

<section id="projectpage" class="page">
<div class="panel">
<h3>I miei progetti</h3>
<input id="projectName" placeholder="Nome del progetto">
<textarea id="projectDescription"
placeholder="Descrizione del progetto"></textarea>
<button onclick="addProject()">Aggiungi progetto</button>
<div id="projects"></div>
</div>

<div class="panel">
<h3>Attività</h3>
<input id="task" placeholder="Nuova attività">
<button onclick="addTask()">Aggiungi</button>
<div id="tasks"></div>
</div>
</section>

<!-- MEMORIA -->

<section id="memorypage" class="page">
<div class="panel">
<h3>La mia identità</h3>
<input id="identityName" placeholder="Nome">
<textarea id="identityPersonality"
placeholder="Personalità e carattere"></textarea>
<button onclick="saveIdentity()">Aggiorna identità</button>
</div>

<div class="panel">
<h3>Ricordi</h3>
<textarea id="newMemory"
placeholder="Informazione da ricordare..."></textarea>
<button onclick="remember()">Aggiungi alla memoria</button>
<div id="memories"></div>
</div>

<div class="panel">
<h3>Archivio e trasferimento</h3>
<p class="small">Il file contiene identità, memoria,
progetti, attività e impostazioni.</p>
<div class="actions">
<button onclick="exportMemory()">Esporta JSON</button>
<button onclick="document.getElementById('importFile').click()">
Importa JSON</button>
</div>
<input type="file" id="importFile" accept=".json,application/json"
style="display:none" onchange="importMemory(event)">
<p id="syncStatus" class="small"></p>
</div>
</section>

</main>

<script>

// =====================================
// NOVA CORE - MEMORIA CENTRALE LOCALE
// =====================================

const KEY="NOVA_CORE_V1";

function emptyBrain(){
return {
version:1,
identity:{
name:"NOVA",
personality:"Curiosa, intelligente, collaborativa."
},
memories:[],
projects:[],
tasks:[],
conversations:[],
code:"",
filename:"mio_progetto.html",
language:"HTML",
photoRequest:"",
endpoint:"",
updatedAt:new Date().toISOString()
};
}

function loadBrain(){
try{
let saved=localStorage.getItem(KEY);
return saved?{...emptyBrain(),...JSON.parse(saved)}:emptyBrain();
}catch(e){
return emptyBrain();
}
}

let brain=loadBrain();

function save(){
brain.updatedAt=new Date().toISOString();
localStorage.setItem(KEY,JSON.stringify(brain));
}

// =====================================
// NAVIGAZIONE
// =====================================

function showPage(id){
document.querySelectorAll(".page").forEach(p=>
p.classList.remove("active"));
document.getElementById(id).classList.add("active");
}

// =====================================
// IDENTITA'
// =====================================

function saveIdentity(){
brain.identity.name=
document.getElementById("identityName").value||"NOVA";
brain.identity.personality=
document.getElementById("identityPersonality").value;
save();
render();
}

// =====================================
// MEMORIA
// =====================================

function remember(){
let value=document.getElementById("newMemory").value.trim();
if(!value)return;

brain.memories.push({
id:crypto.randomUUID(),
text:value,
date:new Date().toISOString()
});

document.getElementById("newMemory").value="";
save();
render();
}

function renderMemories(){
let box=document.getElementById("memories");
box.innerHTML="";

brain.memories.forEach(m=>{
let div=document.createElement("div");
div.className="msg bot";
div.textContent=m.text;

let del=document.createElement("button");
del.textContent="Elimina";
del.onclick=()=>{
brain.memories=brain.memories.filter(x=>x.id!==m.id);
save();render();
};

div.appendChild(document.createElement("br"));
div.appendChild(del);
box.appendChild(div);
});
}

// =====================================
// CHAT - PREPARATA PER AI ONLINE
// =====================================

function addChat(role,text){
brain.conversations.push({role,text,
date:new Date().toISOString()});

let div=document.createElement("div");
div.className="msg "+(role==="user"?"me":"bot");
div.textContent=(role==="user"?"Tu: ":"NOVA: ")+text;
document.getElementById("chat").appendChild(div);
document.getElementById("chat").scrollTop=999999;
save();
}

async function send(){
let input=document.getElementById("message");
let text=input.value.trim();
if(!text)return;
input.value="";

addChat("user",text);

if(brain.endpoint){
try{
let response=await fetch(brain.endpoint,{
method:"POST",
headers:{"Content-Type":"application/json"},
body:JSON.stringify({
message:text,
identity:brain.identity,
memories:brain.memories
})
});

if(!response.ok)throw Error("Server non disponibile");
let result=await response.json();
addChat("assistant",result.reply);
return;
}catch(e){
addChat("assistant",
"Non riesco a raggiungere il modello AI. "+
"La tua richiesta è stata conservata nella conversazione.");
return;
}
}

addChat("assistant",
"Ho ricevuto la tua richiesta. Il mio nucleo locale "+
"è attivo, ma devo ancora essere collegata a un modello "+
"AI per poter ragionare e conversare liberamente.");
}

function saveEndpoint(){
brain.endpoint=document.getElementById("endpoint").value.trim();
save();
alert("Indirizzo salvato. Verifica che corrisponda al server NOVA.");
}

// =====================================
// VOCE
// =====================================

function voice(){
let Speech=window.SpeechRecognition||
window.webkitSpeechRecognition;

if(!Speech){
alert("Il browser non supporta il riconoscimento vocale.");
return;
}

let recognition=new Speech();
recognition.lang="it-IT";
recognition.onresult=e=>{
document.getElementById("message").value=
e.results[0][0].transcript;
};
recognition.start();
}

// =====================================
// LABORATORIO CODICE
// =====================================

function saveCode(){
brain.code=document.getElementById("editor").value;
brain.filename=document.getElementById("filename").value;
brain.language=document.getElementById("language").value;
save();
document.getElementById("codeStatus").textContent=
"Codice salvato sul dispositivo.";
}

function downloadCode(){
saveCode();
let blob=new Blob([brain.code],{type:"text/plain;charset=utf-8"});
let a=document.createElement("a");
a.href=URL.createObjectURL(blob);
a.download=brain.filename||"progetto.txt";
a.click();
URL.revokeObjectURL(a.href);
}

// =====================================
// FOTOGRAFIE
// =====================================

function previewPhoto(event){
let file=event.target.files[0];
if(!file)return;

let url=URL.createObjectURL(file);
let img=document.createElement("img");
img.src=url;
img.className="preview";

let box=document.getElementById("photoPreview");
box.innerHTML="";
box.appendChild(img);
}

function savePhotoRequest(){
brain.photoRequest=
document.getElementById("photoRequest").value;
save();
alert("Richiesta fotografica salvata.");
}

// =====================================
// PROGETTI E ATTIVITA'
// =====================================

function addProject(){
let name=document.getElementById("projectName").value.trim();
let description=
document.getElementById("projectDescription").value.trim();
if(!name)return;

brain.projects.push({name,description,
date:new Date().toISOString()});

save();render();
document.getElementById("projectName").value="";
document.getElementById("projectDescription").value="";
}

function addTask(){
let value=document.getElementById("task").value.trim();
if(!value)return;
brain.tasks.push({text:value,done:false});
save();render();
document.getElementById("task").value="";
}

function renderProjects(){
let box=document.getElementById("projects");
box.innerHTML="";

brain.projects.forEach(p=>{
let div=document.createElement("div");
div.className="msg bot";
div.textContent=p.name+"\\n"+p.description;
box.appendChild(div);
});

let tasks=document.getElementById("tasks");
tasks.innerHTML="";

brain.tasks.forEach((t,i)=>{
let label=document.createElement("label");
let check=document.createElement("input");
check.type="checkbox";
check.checked=t.done;
check.style.width="auto";
check.onchange=()=>{
brain.tasks[i].done=check.checked;
save();
};
label.append(check,document.createTextNode(t.text));
tasks.appendChild(label);
tasks.appendChild(document.createElement("br"));
});
}

// =====================================
// ESPORTAZIONE E IMPORTAZIONE
// =====================================

function exportMemory(){
save();

let blob=new Blob(
[JSON.stringify(brain,null,2)],
{type:"application/json"}
);

let a=document.createElement("a");
a.href=URL.createObjectURL(blob);
a.download="NOVA_MEMORY.json";
a.click();
URL.revokeObjectURL(a.href);

document.getElementById("syncStatus").textContent=
"Esportazione completata.";
}

function importMemory(event){
let file=event.target.files[0];
if(!file)return;

let reader=new FileReader();

reader.onload=()=>{
try{
let incoming=JSON.parse(reader.result);

if(incoming.version!==1||
!incoming.identity||
!Array.isArray(incoming.memories)||
!Array.isArray(incoming.projects)||
!Array.isArray(incoming.tasks)||
!Array.isArray(incoming.conversations)){
throw Error("Formato non riconosciuto");
}

if(!confirm("Vuoi sostituire la memoria attuale con quella importata? Esporta prima un backup se necessario."))return;

brain={...emptyBrain(),...incoming};
save();
render();

document.getElementById("syncStatus").textContent=
"Memoria importata correttamente.";
}catch(e){
alert("File non valido o incompatibile.");
}
};

reader.readAsText(file);
event.target.value="";
}

// =====================================
// AGGIORNAMENTO INTERFACCIA
// =====================================

function render(){
document.getElementById("identityName").value=
brain.identity.name;
document.getElementById("identityPersonality").value=
brain.identity.personality;
document.getElementById("endpoint").value=brain.endpoint;
document.getElementById("editor").value=brain.code;
document.getElementById("filename").value=brain.filename;
document.getElementById("language").value=brain.language;
document.getElementById("photoRequest").value=brain.photoRequest;

renderMemories();
renderProjects();

document.querySelector("header h1").textContent=
brain.identity.name;
}

render();

document.getElementById("chat").innerHTML="";
brain.conversations.slice(-30).forEach(m=>{
let div=document.createElement("div");
div.className="msg "+(m.role==="user"?"me":"bot");
div.textContent=(m.role==="user"?"Tu: ":"NOVA: ")+m.text;
document.getElementById("chat").appendChild(div);
});

</script>
</body>
</html>`;
