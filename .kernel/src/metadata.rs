//! Best-effort metadata refresh. No database operation holds a document ticket.
use super::*;
use std::sync::{OnceLock, RwLock, mpsc::{sync_channel,SyncSender}};
use std::time::UNIX_EPOCH;
static REQUEST:OnceLock<SyncSender<()>>=OnceLock::new();
static CARDS:OnceLock<RwLock<HashMap<String,Value>>>=OnceLock::new();

pub(super) struct Notify(pub bool);
impl Drop for Notify{
 fn drop(&mut self){ if self.0 { if let Some(tx)=REQUEST.get(){let _=tx.try_send(());} } }
}
pub(super) fn begin(root:&Path, shutdown:Arc<AtomicBool>){
 let script=root.join(".metadata/metadata.py");
 if !script.is_file()||env::var_os("FULLMETA_DISABLE_INDEX").is_some(){return;}
 let (tx,rx)=sync_channel(1);
 if REQUEST.set(tx).is_err(){return;}
 let python=env::var_os("FULLMETA_PYTHON").unwrap_or_else(||if cfg!(windows){"python".into()}else{"python3".into()});
 thread::spawn(move||{
  while !shutdown.load(Ordering::SeqCst){
   let result=std::process::Command::new(&python).arg("-I").arg(&script).arg("cards").output();
   let rows=result.ok().filter(|o|o.status.success()).and_then(|o|serde_json::from_slice::<Vec<Value>>(&o.stdout).ok());
   if let Some(entries)=rows{
     let mut next=HashMap::new();
     for entry in entries{if let Some(name)=entry["path"].as_str(){next.insert(name.to_owned(),entry);}}
     if let Ok(mut write)=CARDS.get_or_init(Default::default).write(){*write=next;}
   }else{eprintln!("Workspace metadata unavailable. Using file scans.");}
   if rx.recv_timeout(Duration::from_secs(90)).is_ok(){thread::sleep(Duration::from_millis(3500));while rx.try_recv().is_ok(){}}
  }
 });
}
pub(super) fn card(path:&str,file:&Path)->Option<Value>{
 let stat=fs::symlink_metadata(file).ok()?;
 if !stat.is_file(){return None}
 let t=stat.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_nanos().to_string();
 let mut card=CARDS.get()?.read().ok()?.get(path)?.clone();
 if card["stamp"]!=t||card["bytes"]!=stat.len(){return None}
 card.as_object_mut()?.remove("stamp");
 card["indexed"]=json!(true);
 Some(card)
}
// Read a bounded neighborhood from the local index. No file contents or SQL
// are accepted from the browser.
pub(super) fn graph(root:&Path,query:&str)->Result<Value,String>{
    let python=env::var_os("FULLMETA_PYTHON").unwrap_or_else(||if cfg!(windows){"python".into()}else{"python3".into()});
    let mut cmd=std::process::Command::new(python);
    cmd.args(["-I","-B"]).arg(root.join(".metadata/graph.py"));
    for key in ["document","focus","search","relation","level","offset"]{
        let value=query_parameter(query,key).unwrap_or_default();
        if value.len()>2048 || value.chars().any(char::is_control){return Err("Invalid graph query".into())}
        cmd.arg(value);
    }
    let out=cmd.output().map_err(|e|e.to_string())?;
    if !out.status.success(){return Err("The requested graph is unavailable. Check the index and selected path.".into())}
    serde_json::from_slice(&out.stdout).map_err(|e|e.to_string())
}
