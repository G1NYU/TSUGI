use std::{collections::{BTreeMap,BTreeSet}, slice};
const LIMIT: usize = 100_000;
const INVALID: &str = "invalid";
include!("actual-reconcile.rs");

fn validate_flat(input: &[u32], suppress:u32, n:usize)->bool {
    if suppress>1 || n>200_000 || input.len()!=n*3 {return false}
    let mut previous=(0,0);
    let mut prior=0; let mut current=0;
    for row in input.chunks_exact(3) {
        let (title,chapter,f)=(row[0],row[1],row[2]);
        if title==0 || chapter==0 || (title,chapter)<=previous || f==0 || f>15 ||
            (f&2!=0 && f&1==0) || (f&8!=0 && f&4==0) || f&5==0 {return false}
        prior+=usize::from(f&1!=0); current+=usize::from(f&4!=0);
        previous=(title,chapter);
    }
    prior<=LIMIT && current<=LIMIT && n<=LIMIT
}
fn flat(input:&[u32], suppress:u32, output:&mut[u8])->i32 {
    if !validate_flat(input,suppress,output.len()) {return -1}
    let mut start=0;
    while start<output.len() {
        let title=input[start*3]; let mut end=start; let mut observed=false;
        while end<output.len() && input[end*3]==title {
            if input[end*3+2]&1!=0 { observed=true; }
            end+=1;
        }
        for i in start..end {
            let f=input[i*3+2]; let unread=f&4!=0&&f&8==0;
            let pending=unread&&(f&2!=0||(observed&&suppress==0&&f&1==0));
            output[i]=if pending {3} else {1};
        }
        start=end;
    }
    1
}
fn fetched(id:u32)->i64 { if id%17==0 { i64::MAX-5 } else { i64::from(id%31)-10 } }
fn reference(input:&[u32], suppress:u32, output:&mut[u8], order:&mut[u32])->i32 {
    if !validate_flat(input,suppress,output.len()) || order.len()!=output.len() {return -1}
    let mut previous=Baseline::default(); previous.suppress_next=suppress==1;
    let mut current=Snapshot::new();
    for row in input.chunks_exact(3) {
        let (title,ch,f)=(row[0],row[1],row[2]);
        if ch>i32::MAX as u32 || title>i32::MAX as u32 {return -1}
        let tk=format!("{title:064x}"); let ck=format!("{ch:064x}");
        let pr=previous.titles.entry(tk.clone()).or_default();
        let cr=current.entry(tk).or_default();
        if f&1!=0 {pr.known.insert(ck.clone());}
        if f&2!=0 {pr.pending.insert(ck.clone());}
        if f&4!=0 {cr.insert(ck,Chapter{id:ch as i32,manga_id:title as i32,read:f&8!=0,fetched:fetched(ch)});}
    }
    let Ok((next,pending))=reconcile(&previous,&current) else {return -1};
    for (i,row) in input.chunks_exact(3).enumerate() {
        let title=&next.titles[&format!("{:064x}",row[0])]; let key=format!("{:064x}",row[1]);
        output[i]=if title.pending.contains(&key) {3} else if title.known.contains(&key) {1} else {0};
    }
    for (i,row) in pending.iter().enumerate() {order[i]=row.id as u32;}
    pending.len() as i32
}
unsafe fn bounds<'a>(input:*const u32,len:usize,output:*mut u8,n:usize)->Option<(&'a [u32],&'a mut [u8])>{
    if input.is_null() || output.is_null() || n>200_000 || len>600_000 || len!=n*3 {return None}
    // The test-only host owns disjoint appropriately aligned arrays.
    Some((unsafe{slice::from_raw_parts(input,len)},unsafe{slice::from_raw_parts_mut(output,n)}))
}
#[no_mangle] pub unsafe extern "C" fn tsugi_reconcile(input:*const u32,len:usize,suppress:u32,out:*mut u8,n:usize)->i32 {
    let Some((input,out))=(unsafe{bounds(input,len,out,n)}) else{return -1};
    flat(input,suppress,out)
}
#[no_mangle] pub unsafe extern "C" fn tsugi_actual_reference(input:*const u32,len:usize,suppress:u32,out:*mut u8,n:usize,order:*mut u32)->i32 {
    let Some((input,out))=(unsafe{bounds(input,len,out,n)}) else{return -1};
    if order.is_null(){return -1}
    reference(input,suppress,out,unsafe{slice::from_raw_parts_mut(order,n)})
}
