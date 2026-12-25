use serde_json::{Value, json};
use crate::{edit_schema, edit_symbols, edit_effects};

pub fn execute(request: &Value) -> Result<Value, String> {
    let schema=crate::schema_for_request(request)?;
    execute_with_schema(request,&schema)
}

pub fn execute_with_schema(request:&Value,schema:&Value)->Result<Value,String>{
    let action=request.get("transaction").and_then(Value::as_str).ok_or("Model transaction requires a transaction name.")?;
    let model=request.get("model").ok_or("Model transaction requires model JSON.")?;
    match action {
        "set_item"=>set_item(model,request,schema),
        "insert_item"=>insert_item(model,request,schema),
        "remove_item"=>remove_item(model,request,schema),
        "deletion_blockers"=>{
            let prior=crate::schema::validate(model,schema);
            let candidate=remove_item(model,request,schema)?;
            Ok(json!(crate::schema::validate(&candidate,schema).into_iter().filter(|error|!prior.contains(error)).collect::<Vec<_>>()))
        },
        "move_item"|"move_geometry_feature"=>move_item(model,request,schema),
        "clone_item"=>clone_item(model,request,schema),
        "rename_symbol"|"rename_definition_symbol"=>{
            let path=if request.get("path").is_some(){parts(request.get("path"),"symbol")?}
                else {legacy_symbol_path(model,request,schema)?};
            edit_symbols::rename(model,schema,&path,request.get("nextSymbol").and_then(Value::as_str).ok_or("The next symbol is required.")?)
        },
        _=>Err(format!("Unknown model transaction {action:?}."))
    }
}

pub fn execute_validated(request:&Value)->Result<Value,String>{
    let schema=crate::schema_for_request(request)?;
    execute_validated_with_schema(request, &schema)
}

pub fn execute_validated_with_schema(request:&Value,schema:&Value)->Result<Value,String>{
    let candidate=execute_with_schema(request,&schema)?;
    let errors=crate::schema::validate(&candidate,&schema);
    Ok(json!({"model":candidate,"validationErrors":errors}))
}

#[derive(Clone,PartialEq,Eq,Debug)]
pub(crate) enum Part {Key(String),Index(usize)}

fn parts(value:Option<&Value>,label:&str)->Result<Vec<Part>,String>{
    let values=value.and_then(Value::as_array).ok_or_else(||format!("A {label} path is required."))?;
    if values.is_empty(){return Err(format!("A {label} path is required."));}
    values.iter().map(|v|if let Some(s)=v.as_str(){Ok(Part::Key(s.into()))}else if let Some(i)=v.as_u64(){Ok(Part::Index(i as usize))}else{Err(format!("{label} path entries must be keys or nonnegative indices."))}).collect()
}

fn path_text(path:&[Part])->String{
    path.iter().map(|p|match p{Part::Key(k)=>k.clone(),Part::Index(i)=>i.to_string()}).collect::<Vec<_>>().join(".")
}

pub(crate) fn get<'a>(mut value:&'a Value,path:&[Part])->Option<&'a Value>{
    for part in path{value=match part{Part::Key(k)=>value.get(k)?,Part::Index(i)=>value.get(*i)?};}Some(value)
}

pub(crate) fn get_mut<'a>(mut value:&'a mut Value,path:&[Part])->Option<&'a mut Value>{
    for part in path{value=match part{Part::Key(k)=>value.get_mut(k)?,Part::Index(i)=>value.get_mut(*i)?};}Some(value)
}

fn set_item(model:&Value,request:&Value,schema:&Value)->Result<Value,String>{
    let path=parts(request.get("path"),"item")?;
    let object_key_from=match edit_schema::at(model,schema,&path)?.pointer("/x-fullmeta-edit/objectKeyFrom"){
        None=>None,
        Some(Value::String(property)) if !property.is_empty()=>Some(property.clone()),
        Some(_)=>return Err("Schema x-fullmeta-edit.objectKeyFrom must name a non-empty item property.".into()),
    };
    if object_key_from.is_some() && !matches!(path.last(),Some(Part::Key(_))){
        return Err("Schema objectKeyFrom requires an object entry path.".into());
    }
    let mut candidate=model.clone();
    let target=get_mut(&mut candidate,&path).ok_or_else(||format!("Cannot apply settings at {}; the item no longer exists.",path_text(&path)))?;
    let previous=target.clone();
    let replacement=request.get("item").ok_or("Model transaction requires an item value.")?.clone();
    *target=replacement.clone();
    edit_symbols::sync(&mut candidate,schema,&path,&previous,&replacement)?;
    if let Some(property)=object_key_from{
        let Some((Part::Key(old_key),parent_path))=path.split_last()else{unreachable!()};
        let next_key=get(&candidate,&path).and_then(|item|item.get(property.as_str())).and_then(Value::as_str)
            .filter(|key|!key.trim().is_empty())
            .ok_or_else(||format!("Object entry {property} must be a non-empty string."))?.to_string();
        if next_key.as_str()!=old_key.as_str(){
            let parent=get_mut(&mut candidate,parent_path).and_then(Value::as_object_mut)
                .ok_or("The object entry parent no longer exists.")?;
            if parent.contains_key(&next_key){return Err(format!("Object entry {next_key:?} already exists."));}
            let item=parent.remove(old_key).ok_or("The object entry no longer exists.")?;
            parent.insert(next_key,item);
        }
    }
    Ok(candidate)
}

fn ensure_array(model:&mut Value,schema:&Value,path:&[Part])->Result<(),String>{
    if get(model,path).is_none(){
        let declared=edit_schema::at(model,schema,path)?;
        if declared.get("type").and_then(Value::as_str)!=Some("array"){return Err("Missing insertion target must declare an array schema.".into());}
        let Some((Part::Key(key),parent))=path.split_last()else{return Err("Missing insertion target requires an object property.".into());};
        let object=get_mut(model,parent).and_then(Value::as_object_mut).ok_or("The insertion target parent does not exist.")?;
        object.insert(key.clone(),json!([]));
    }
    if !get(model,path).is_some_and(Value::is_array){return Err(format!("{} is not an item list.",path_text(path)));}Ok(())
}

fn insert_item(model:&Value,request:&Value,schema:&Value)->Result<Value,String>{
    let path=parts(request.get("arrayPath"),"array")?;
    let mut candidate=model.clone();ensure_array(&mut candidate,schema,&path)?;
    let list=get_mut(&mut candidate,&path).and_then(Value::as_array_mut).ok_or("Insertion target is not an array.")?;
    let index=match request.get("index"){None|Some(Value::Null)=>list.len(),Some(v)=>v.as_u64().map(|v|v as usize).ok_or("Insertion index must be nonnegative.")?};
    if index>list.len(){return Err("Insertion index is out of range.".into());}
    if request.get("preparation").is_some_and(|p|!p.is_null()){
        return Err("Insertion preparations have moved to schema editing policies; insert the complete item value.".into());
    }
    list.insert(index,request.get("item").ok_or("Model transaction requires an item value.")?.clone());
    edit_effects::inserted(&mut candidate,schema,&path,index)?;
    Ok(candidate)
}

fn remove_item(model:&Value,request:&Value,schema:&Value)->Result<Value,String>{
    let path=parts(request.get("path"),"tree item")?;
    let Some((Part::Index(index),parent))=path.split_last()else{return Err("A tree deletion path must end with an array index.".into());};
    let mut candidate=model.clone();
    let list=get_mut(&mut candidate,parent).and_then(Value::as_array_mut).ok_or("Deletion target list does not exist.")?;
    if *index>=list.len(){return Err("The item to delete no longer exists.".into());}
    list.remove(*index);edit_effects::cleanup_keys(model,&mut candidate,schema)?;Ok(candidate)
}

fn move_item(model:&Value,request:&Value,schema:&Value)->Result<Value,String>{
    let source_path=parts(request.get("sourcePath"),"source item")?;
    let destination_path=parts(request.get("destinationPath"),"destination array")?;
    let Some((Part::Index(source_index),source_parent))=source_path.split_last()else{return Err("Source path must end in an item index.".into());};
    if destination_path.starts_with(&source_path){return Err("An item cannot move into its own descendants.".into());}
    let source=get(model,&source_path).ok_or("The source item no longer exists.")?;
    let source_schema=edit_schema::at(model,schema,source_parent)?;
    let target_schema=edit_schema::at(model,schema,&destination_path)?;
    let source_policy=source_schema.pointer("/x-fullmeta-edit/move").ok_or("Moving items is not enabled for this collection.")?;
    let target_policy=target_schema.pointer("/x-fullmeta-edit/move").ok_or("Moving items is not enabled for the destination collection.")?;
    let group=source_policy.get("group").and_then(Value::as_str).ok_or("Move policy must declare a group.")?;
    if target_policy.get("group").and_then(Value::as_str)!=Some(group){return Err("These collections do not accept the same movable items.".into());}
    let scope_name=source_policy.get("scope").and_then(Value::as_str);
    if scope_name!=target_policy.get("scope").and_then(Value::as_str)
        ||edit_schema::scope(model,schema,&source_path,scope_name)?!=edit_schema::scope(model,schema,&destination_path,scope_name)?{
        return Err("Items can only move within their declared editing scope.".into());
    }
    for policy in [source_policy,target_policy]{
        if let Some(reference)=policy.get("itemSchema").and_then(Value::as_str){
            let accepted=crate::schema::resolve_reference(schema,reference)?;
            if !accepts_item(accepted,schema,source,0)?{return Err("This item type is not accepted by the move policy.".into());}
        }
    }
    let requested=request.get("index").and_then(Value::as_u64).map(|i|i as usize).ok_or("Move requires an insertion index.")?;
    let same=source_parent==destination_path.as_slice();
    let mut adjusted=destination_path.clone();
    if destination_path.starts_with(source_parent)&&destination_path.len()>source_parent.len(){
        if let Some(Part::Index(i))=adjusted.get_mut(source_parent.len()){if *source_index<*i{*i-=1;}}
    }
    let mut candidate=model.clone();
    let list=get_mut(&mut candidate,source_parent).and_then(Value::as_array_mut).ok_or("The source list no longer exists.")?;
    if *source_index>=list.len(){return Err("The source item no longer exists.".into());}let removed=list.remove(*source_index);
    let index=if same&&*source_index<requested{requested-1}else{requested};
    let destination=get_mut(&mut candidate,&adjusted).and_then(Value::as_array_mut).ok_or("The destination list no longer exists.")?;
    if index>destination.len(){return Err("Destination index is out of range.".into());}
    destination.insert(index,removed);
    edit_effects::cleanup_keys(model,&mut candidate,schema)?;Ok(candidate)
}

// A draft can be incomplete while its discriminator still identifies an allowed
// variant. Full structural validation remains the caller's explicit operation.
fn accepts_item(node:&Value,root:&Value,value:&Value,depth:usize)->Result<bool,String>{
    if depth>64{return Err("Move schema recursion is too deep.".into());}
    if let Some(reference)=node.get("$ref").and_then(Value::as_str){return accepts_item(crate::schema::resolve_reference(root,reference)?,root,value,depth+1);}
    if let Some(branches)=node.get("oneOf").or_else(||node.get("anyOf")).and_then(Value::as_array){
        for branch in branches{if accepts_item(branch,root,value,depth+1)?{return Ok(true);}}return Ok(false);
    }
    let constants:Vec<_>=node.get("properties").and_then(Value::as_object).into_iter().flatten().filter_map(|(key,s)|s.get("const").map(|v|(key,v))).collect();
    if !constants.is_empty(){return Ok(constants.iter().all(|(key,v)|value.get(*key)==Some(*v)));}
    Ok(crate::schema::validate_with_root(value,node,root).is_empty())
}

fn clone_item(model:&Value,request:&Value,schema:&Value)->Result<Value,String>{
    let path=parts(request.get("arrayPath"),"array")?;
    let source=request.get("source").ok_or("Model transaction requires a source item.")?;
    let mut copy=source.clone();let mut ids=Vec::new();collect_ids(model,&mut ids);replace_owned_ids(&mut copy,&mut ids);
    if let Some(name)=source.get("name").and_then(Value::as_str).filter(|s|!s.is_empty()).or_else(||source.get("id").and_then(Value::as_str)){
        if copy.get("name").is_some(){
            let base=format!("Copy of {name}");let mut name=base.clone();let mut suffix=2;
            let names:Vec<_>=get(model,&path).and_then(Value::as_array).into_iter().flatten().filter_map(|v|v.get("name").and_then(Value::as_str)).collect();
            while names.contains(&name.as_str()){name=format!("{base} {suffix}");suffix+=1;}copy["name"]=json!(name);
        }
    }
    edit_symbols::unique_clone(model,schema,&path,&mut copy)?;
    edit_effects::clone_policies(model,schema,&path,&mut copy)?;Ok(copy)
}

// Compatibility for callers using the earlier collection/index API: discover
// the collection and its symbol declaration through schema annotations.
fn legacy_symbol_path(model:&Value,request:&Value,schema:&Value)->Result<Vec<Part>,String>{
    let collection=request.get("collection").and_then(Value::as_str).ok_or("Rename requires a symbol path.")?;
    let index=request.get("index").and_then(Value::as_u64).ok_or("Rename requires an item index.")? as usize;
    let nodes=edit_schema::walk(model,schema)?;
    let lists:Vec<_>=nodes.iter().filter(|(p,_)|matches!(p.last(),Some(Part::Key(key))if key==collection)&&get(model,p).is_some_and(Value::is_array)).collect();
    if lists.len()!=1{return Err("Rename collection is missing or ambiguous; supply an explicit path.".into());}
    let mut item=lists[0].0.clone();item.push(Part::Index(index));
    let symbols:Vec<_>=nodes.iter().filter(|(p,s)|p.starts_with(&item)&&p.len()==item.len()+1&&s.pointer("/x-fullmeta-edit/symbol").is_some()).collect();
    if symbols.len()!=1{return Err("Rename item must declare one symbol property.".into());}Ok(symbols[0].0.clone())
}

fn collect_ids(value: &Value, ids: &mut Vec<String>) {
    match value {
        Value::Array(array) => for item in array { collect_ids(item, ids); },
        Value::Object(object) => {
            if let Some(id) = object.get("id").and_then(Value::as_str) { ids.push(id.into()); }
            for item in object.values() { collect_ids(item, ids); }
        }
        _ => {}
    }
}

fn replace_owned_ids(value: &mut Value, ids: &mut Vec<String>) {
    match value {
        Value::Array(array) => for item in array { replace_owned_ids(item, ids); },
        Value::Object(object) => {
            if let Some(old) = object.get("id").and_then(Value::as_str).map(|id| format!("{id}_copy")) {
                let new = unique_id(ids, &old);
                ids.push(new.clone());
                object.insert("id".into(), Value::String(new));
            }
            for item in object.values_mut() { replace_owned_ids(item, ids); }
        }
        _ => {}
    }
}

fn unique_id(ids: &[String], base: &str) -> String {
    let mut stem: String = base.chars().map(|character| {
        if character.is_ascii_alphanumeric() || character == '_' { character } else { '_' }
    }).collect();
    if stem.chars().next().is_some_and(|character| !character.is_ascii_alphabetic()) {
        let remainder = stem.trim_start_matches(|character: char| !character.is_ascii_alphabetic()).to_string();
        stem = format!("item_{remainder}");
    }
    if stem.is_empty() { stem = "item".into(); }
    stem.truncate(52);
    let mut candidate = stem.clone();
    let mut suffix = 2;
    while ids.iter().any(|id| id == &candidate) { candidate = format!("{stem}_{suffix}"); suffix += 1; }
    candidate
}
