//! Small declarative edit policies. Paths and application relationships belong
//! to the supplied schema; this module only executes generic list/map edits.
use serde_json::Value;
use crate::{edit_schema, transactions::{Part, get, get_mut}};

pub(crate) fn expand(value: &Value, base: &[Part], path: &[Value]) -> Result<Vec<Vec<Part>>, String> {
    fn visit(value: &Value, current: Vec<Part>, rest: &[Value], out: &mut Vec<Vec<Part>>) -> Result<(), String> {
        let Some((part, tail)) = rest.split_first() else { out.push(current); return Ok(()); };
        if part.as_str() == Some("*") {
            if let Some(array) = value.as_array() {
                for (index, child) in array.iter().enumerate() { let mut next=current.clone(); next.push(Part::Index(index)); visit(child,next,tail,out)?; }
            } else if let Some(object) = value.as_object() {
                for (key, child) in object { let mut next=current.clone(); next.push(Part::Key(key.clone())); visit(child,next,tail,out)?; }
            }
        } else {
            let part = if let Some(key) = part.as_str() { Part::Key(key.into()) }
                else if let Some(index) = part.as_u64() { Part::Index(index as usize) }
                else { return Err("Edit policy paths require strings or nonnegative indices.".into()); };
            let child = match &part { Part::Key(key)=>value.get(key), Part::Index(index)=>value.get(*index) };
            let mut next=current; next.push(part);
            if let Some(child)=child { visit(child,next,tail,out)?; }
            else if tail.is_empty() { out.push(next); }
        }
        Ok(())
    }
    let mut out=Vec::new();
    if let Some(source)=get(value,base) { visit(source,base.to_vec(),path,&mut out)?; }
    Ok(out)
}

fn policy_path<'a>(policy: &'a Value, key: &str) -> Result<&'a [Value],String> {
    policy.get(key).and_then(Value::as_array).map(Vec::as_slice)
        .ok_or_else(||format!("Edit policy {key} must be a path array."))
}

pub(crate) fn inserted(model: &mut Value, root: &Value, array_path: &[Part], index: usize) -> Result<(),String> {
    let schema=edit_schema::at(model,root,array_path)?;
    let Some(effects)=schema.pointer("/x-fullmeta-edit/onInsert") else {return Ok(());};
    let effects=effects.as_array().ok_or("x-fullmeta-edit.onInsert must be an array.")?;
    let mut item_path=array_path.to_vec(); item_path.push(Part::Index(index));
    for effect in effects {
        if effect.get("operation").and_then(Value::as_str)!=Some("appendUnique") {
            return Err("Unsupported schema insertion operation.".into());
        }
        if let Some(property)=effect.get("requireValidReference").and_then(Value::as_str) {
            let mut path=item_path.clone();path.push(Part::Key(property.into()));
            let property_schema=edit_schema::at(model,root,&path)?;
            let contract=property_schema.get("x-fullmeta-modelReference").ok_or("Insertion policy requires a declared reference.")?;
            let key=contract.get("targetProperty").and_then(Value::as_str).unwrap_or("id");
            let candidates=edit_schema::references(model,root,&path,contract)?;
            if !candidates.iter().any(|(target,_)|target.get(key)==get(model,&path)) {continue;}
        }
        let item=get(model,&item_path).ok_or("Inserted item no longer exists.")?;
        let value_path=policy_path(effect,"valuePath")?;
        let values=expand(item,&[],value_path)?;
        let value=values.first().and_then(|p|get(item,p)).cloned().ok_or("Insertion policy value is missing.")?;
        let scope=edit_schema::scope(model,root,array_path,effect.get("scope").and_then(Value::as_str))?;
        let targets=expand(model,&scope,policy_path(effect,"targetPath")?)?;
        for target in targets {
            if let Some(related)=effect.get("related") {
                let related_scope=edit_schema::scope(model,root,array_path,related.get("scope").and_then(Value::as_str))?;
                let records=expand(model,&related_scope,policy_path(related,"path")?)?;
                let matches=related.get("matches").and_then(Value::as_array).ok_or("Insertion relation requires matches.")?;
                let mut related_match=false;
                for record in records {
                    let mut all=true;
                    for condition in matches {
                        let record_value=get(model,&record).and_then(|v|expand(v,&[],policy_path(condition,"path").ok()?).ok()
                            .and_then(|ps|ps.first().and_then(|p|get(v,p)).cloned()));
                        let expected=if let Some(spec)=condition.get("equalsScope") {
                            let scope=edit_schema::scope(model,root,array_path,spec.get("scope").and_then(Value::as_str))?;
                            expand(model,&scope,policy_path(spec,"path")?)?.first().and_then(|p|get(model,p)).cloned()
                        } else if let Some(path)=condition.get("equalsTargetParent").and_then(Value::as_array) {
                            let parent=&target[..target.len().saturating_sub(1)];
                            expand(model,parent,path)?.first().and_then(|p|get(model,p)).cloned()
                        } else { return Err("Insertion relation requires equalsScope or equalsTargetParent.".into()); };
                        if record_value.is_none() || expected.is_none() || record_value!=expected {all=false;break;}
                    }
                    if all {related_match=true;break;}
                }
                if !related_match {continue;}
            }
            if get(model,&target).is_none() && effect.get("create").and_then(Value::as_bool)==Some(true) {
                let target_schema=edit_schema::at(model,root,&target)?;
                if target_schema.get("type").and_then(Value::as_str)!=Some("array") {return Err("Insertion target must declare an array schema.".into());}
                let (Some(Part::Key(key)),parent)=(target.last(),&target[..target.len().saturating_sub(1)]) else {return Err("Cannot create insertion target.".into());};
                if let Some(object)=get_mut(model,parent).and_then(Value::as_object_mut) {object.insert(key.clone(),Value::Array(Vec::new()));}
            }
            if let Some(list)=get_mut(model,&target).and_then(Value::as_array_mut) {
                if !list.contains(&value) {list.push(value.clone());}
            }
        }
    }
    Ok(())
}

/// Remove keyed references only when this edit removed an eligible target.
/// Existing dangling keys remain drafts for the application's validator.
pub(crate) fn cleanup_keys(before: &Value, after: &mut Value, root: &Value) -> Result<(),String> {
    for (path,schema) in edit_schema::walk(after,root)? {
        let Some(contract)=schema.get("x-fullmeta-modelReference") else {continue;};
        if contract.get("keyReference").and_then(Value::as_bool)!=Some(true)
            || contract.get("onDelete").and_then(Value::as_str)!=Some("remove") {continue;}
        let property=contract.get("targetProperty").and_then(Value::as_str).unwrap_or("id");
        // Resolve the same scope by its stable ID when surrounding arrays moved.
        let scope=edit_schema::scope(after,root,&path,contract.get("scope").and_then(Value::as_str))?;
        let before_scope=matching_scope(before,after,&scope,root)?;
        let mut before_path=before_scope;before_path.extend_from_slice(&path[scope.len()..]);
        let old=edit_schema::references(before,root,&before_path,contract)?;
        let new=edit_schema::references(after,root,&path,contract)?;
        let removed:Vec<Value>=old.iter().filter_map(|(v,_)|v.get(property))
            .filter(|id|!new.iter().any(|(v,_)|v.get(property)==Some(*id))).cloned().collect();
        if let Some(map)=get_mut(after,&path).and_then(Value::as_object_mut) {
            for id in removed {if let Some(id)=id.as_str(){map.remove(id);}}
        }
    }
    Ok(())
}

fn matching_scope(before:&Value,after:&Value,path:&[Part],root:&Value)->Result<Vec<Part>,String>{
    let Some(id)=get(after,path).and_then(|v|v.get("id")) else {return Ok(path.to_vec());};
    if get(before,path).and_then(|v|v.get("id"))==Some(id) {return Ok(path.to_vec());}
    let schema=edit_schema::at(after,root,path)?;
    let role=schema.pointer("/x-fullmeta-edit/scope");
    Ok(edit_schema::walk(before,root)?.into_iter().find(|(p,s)|s.pointer("/x-fullmeta-edit/scope")==role
        && get(before,p).and_then(|v|v.get("id"))==Some(id)).map(|(p,_)|p).unwrap_or_else(||path.to_vec()))
}

pub(crate) fn clone_policies(model:&Value,root:&Value,array_path:&[Part],copy:&mut Value)->Result<(),String>{
    let mut context=model.clone();
    let list=get_mut(&mut context,array_path).and_then(Value::as_array_mut).ok_or("Clone target must be an array.")?;
    let index=list.len();list.push(copy.clone());
    let mut item_path=array_path.to_vec();item_path.push(Part::Index(index));
    let schema=edit_schema::at(&context,root,&item_path)?;
    if schema.pointer("/x-fullmeta-edit/clone/enabled").and_then(Value::as_bool)==Some(false) {
        return Err(schema.pointer("/x-fullmeta-edit/clone/message").and_then(Value::as_str).unwrap_or("Duplication is disabled for this item.").into());
    }
    let owner=copy.clone();
    for (path,schema) in edit_schema::walk(&context,root)?.into_iter().filter(|(p,_)|p.starts_with(&item_path)) {
        let relative=&path[item_path.len()..];
        if let Some(template)=schema.pointer("/x-fullmeta-edit/cloneTemplate").and_then(Value::as_str) {
            let current=get(copy,relative).and_then(Value::as_str).unwrap_or("");
            let extension=current.rsplit_once('.').map(|(_,v)|format!(".{v}")).unwrap_or_default();
            let mut remaining=template;
            let mut rendered=String::new();
            while let Some(start)=remaining.find('{') {
                rendered.push_str(&remaining[..start]);
                let end=remaining[start..].find('}').map(|n|n+start).ok_or("Unclosed clone template field.")?;
                let token=&remaining[start+1..end];
                if token=="extension" {rendered.push_str(&extension);remaining=&remaining[end+1..];continue;}
                let field=token.strip_prefix("item.").ok_or("Unsupported clone template field.")?;
                let mut value=&owner;
                for key in field.split('.') {value=value.get(key).ok_or("Clone template field is missing.")?;}
                let text=value.as_str().ok_or("Clone template fields must be strings.")?;
                rendered.push_str(text);
                remaining=&remaining[end+1..];
            }
            rendered.push_str(remaining);
            if let Some(target)=get_mut(copy,relative) {*target=Value::String(rendered);}
        }
        if schema.pointer("/x-fullmeta-edit/cloneReference").and_then(Value::as_str)==Some("firstUnused") {
            let contract=schema.get("x-fullmeta-modelReference").ok_or("Clone allocation requires a reference contract.")?;
            let choices=edit_schema::references(&context,root,&path,contract)?;
            let property=contract.get("targetProperty").and_then(Value::as_str).unwrap_or("id");
            let value=choices.first().and_then(|(v,_)|v.get(property)).cloned().ok_or("Add an unassigned reference target before duplicating this item.")?;
            if let Some(target)=get_mut(copy,relative) {*target=value;}
        }
    }
    Ok(())
}
