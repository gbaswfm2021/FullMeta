// Paths in the API are relative to the installation. "." denotes its root.
pub fn inside(path:&str)->bool {
    path=="." || path.split('/').all(|item| !item.is_empty() && !matches!(item,"."|"..")
        && !item.contains(['\\',':']) && !item.chars().any(char::is_control))
}
pub fn visible(path:&str)->bool {
    path=="." || (inside(path) && !path.split('/').any(|item|item.starts_with('.')))
}
pub fn child(folder:&str,name:&str)->String{
    if folder=="." {name.to_owned()} else {format!("{folder}/{name}")}
}
