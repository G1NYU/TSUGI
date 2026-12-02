//! Windows taskbar thumbnail controls. Music retains exclusive playback ownership.
use std::{cell::RefCell, ptr::null_mut};
use aiostreams_desktop_core::bridge::{MusicFloatingAction as Action, MusicTaskbarState};
use windows::Win32::{
    Foundation::HWND as ComHwnd,
    System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER},
    UI::{Shell::{ITaskbarList3, TaskbarList, THUMBBUTTON, THBN_CLICKED, THB_FLAGS, THB_ICON,
        THB_TOOLTIP, THBF_ENABLED, THBF_DISABLED, THBF_HIDDEN}, WindowsAndMessaging::HICON},
};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, WPARAM},
    UI::{Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
        WindowsAndMessaging::{CreateIcon, DestroyIcon, RegisterWindowMessageW, WM_COMMAND, WM_NCDESTROY}},
};

const SUBCLASS: usize = 0x54535547;
const IDS: [u32; 3] = [0x7a10, 0x7a11, 0x7a12];

// Monochrome inverse glyphs preserve the OS surface and contrast in either theme.
fn icon(kind: usize) -> HICON {
    let and = [0xffu8;32];
    let mut xor = [0u8;32];
    for y in 0..16usize {
        for x in 0..16usize {
            let play = |x:usize,y:usize| (5..=12).contains(&x) && y.abs_diff(7) <= (12-x)/2;
            let on = match kind {
                0 => ((3..=4).contains(&x) && (3..=12).contains(&y)) || play(15-x,y),
                1 => play(x,y),
                2 => ((4..=5).contains(&x) || (10..=11).contains(&x)) && (3..=12).contains(&y),
                _ => ((12..=13).contains(&x) && (3..=12).contains(&y)) || play(x,y),
            };
            if on { xor[y*2+x/8] |= 0x80 >> (x%8); }
        }
    }
    HICON(unsafe { CreateIcon(null_mut(),16,16,1,1,and.as_ptr(),xor.as_ptr()) } as _)
}

struct Inner {
    hwnd: HWND,
    created: u32,
    ready: bool,
    list: Option<ITaskbarList3>,
    state: Option<MusicTaskbarState>,
    icons: [HICON;4],
    command: Box<dyn Fn(u64,Action)>,
}
impl Inner {
    fn refresh(&mut self) -> windows::core::Result<()> {
        if !self.ready || self.hwnd.is_null() || self.icons.iter().any(|icon| icon.0.is_null()) { return Ok(()); }
        let hwnd = ComHwnd(self.hwnd as _);
        let middle=if self.state.is_some_and(|s|!s.paused){2}else{1};
        let buttons=[0,1,2].map(|i|{
            let (glyph,tip,action)=match i{
                0=>(0,"Previous track",Action::Previous),
                1=>(middle,if middle==2{"Pause"}else{"Play"},Action::Toggle),
                _=>(3,"Next track",Action::Next),
            };
            let mut sz_tip=[0u16;260];
            for (slot,ch) in sz_tip.iter_mut().zip(tip.encode_utf16()){*slot=ch;}
            THUMBBUTTON {dwMask:THB_FLAGS|THB_ICON|THB_TOOLTIP,iId:IDS[i],iBitmap:0,hIcon:self.icons[glyph],szTip:sz_tip,
                dwFlags:match self.state{None=>THBF_HIDDEN,Some(state) if state.allows(&action)=>THBF_ENABLED,Some(_)=>THBF_DISABLED}}
        });
        unsafe {
            if let Some(list)=&self.list{list.ThumbBarUpdateButtons(hwnd,&buttons)?;}
            else{
                let list:ITaskbarList3=CoCreateInstance(&TaskbarList,None,CLSCTX_INPROC_SERVER)?;
                list.HrInit()?;
                list.ThumbBarAddButtons(hwnd,&buttons)?;
                self.list=Some(list);
            }
        }
        Ok(())
    }
}
impl Drop for Inner {
    fn drop(&mut self){for icon in self.icons{if !icon.0.is_null(){unsafe{DestroyIcon(icon.0 as _);}}}}
}
pub(super) struct TaskbarMusic{inner:Box<RefCell<Inner>>}
impl TaskbarMusic{
    pub fn attach(hwnd:isize,command:impl Fn(u64,Action)+'static)->Option<Self>{
        let created=unsafe{RegisterWindowMessageW("TaskbarButtonCreated\0".encode_utf16().collect::<Vec<_>>().as_ptr())};
        if created==0{return None;}
        let hwnd=hwnd as HWND;
        let inner=Box::new(RefCell::new(Inner{hwnd,created,ready:false,list:None,state:None,icons:[icon(0),icon(1),icon(2),icon(3)],command:Box::new(command)}));
        let data=inner.as_ref() as *const RefCell<Inner> as usize;
        if unsafe{SetWindowSubclass(hwnd,Some(proc),SUBCLASS,data)}==0{return None;}
        Some(Self{inner})
    }
    pub fn publish(&self,state:Option<MusicTaskbarState>){
        if let Ok(mut inner)=self.inner.try_borrow_mut(){
            if inner.state==state&&inner.list.is_some(){return;}
            inner.state=state;
            if let Err(error)=inner.refresh(){log::warn!("taskbar thumbnail controls: {error}");}
        }
    }
}
impl Drop for TaskbarMusic{
    fn drop(&mut self){let hwnd=self.inner.get_mut().hwnd;if !hwnd.is_null(){unsafe{RemoveWindowSubclass(hwnd,Some(proc),SUBCLASS);}}}
}
unsafe extern "system" fn proc(hwnd:HWND,msg:u32,wparam:WPARAM,lparam:LPARAM,_id:usize,data:usize)->LRESULT{
    // Stable heap allocation; all callbacks and updates are on the window thread.
    let cell=unsafe{&*(data as *const RefCell<Inner>)};
    if let Ok(mut inner)=cell.try_borrow_mut(){
        if msg==inner.created{
            // The shell can recreate its thumbnail after an Explorer restart.
            inner.ready=true;inner.list=None;
            if let Err(error)=inner.refresh(){log::warn!("taskbar thumbnail initialization: {error}");}
        }else if msg==WM_COMMAND && ((wparam>>16)&0xffff)==THBN_CLICKED as usize{
            let action=match (wparam&0xffff) as u32{
                id if id==IDS[0]=>Some(Action::Previous),id if id==IDS[1]=>Some(Action::Toggle),id if id==IDS[2]=>Some(Action::Next),_=>None,
            };
            if let Some(action)=action{
                if let Some(state)=inner.state.filter(|s|s.allows(&action)){(inner.command)(state.epoch,action);}
                return 0;
            }
        }else if msg==WM_NCDESTROY{
            inner.hwnd=null_mut();inner.list=None;
            unsafe{RemoveWindowSubclass(hwnd,Some(proc),SUBCLASS);}
        }
    }
    unsafe{DefSubclassProc(hwnd,msg,wparam,lparam)}
}
