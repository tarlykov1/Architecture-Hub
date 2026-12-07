import {useId,useLayoutEffect,useRef} from 'react'

type Props={
  onContinue:()=>void
  onDiscard:()=>void
  onSave:()=>void
  canSave:boolean
  saveLabel?:string
}

export function UnsavedFlowDecision({onContinue,onDiscard,onSave,canSave,saveLabel='Сохранить'}:Props){
  const dialog=useRef<HTMLDialogElement>(null)
  const resume=useRef<HTMLButtonElement>(null)
  const title=useId()
  const description=useId()
  useLayoutEffect(()=>{
    const element=dialog.current!
    element.showModal()
    resume.current?.focus()
    return()=>{if(element.open)element.close()}
  },[])
  const finish=(action:()=>void)=>{
    dialog.current?.close()
    action()
  }
  return <dialog ref={dialog} role="alertdialog" aria-modal="true" aria-labelledby={title} aria-describedby={description}
    className="unsavedFlowDecision" onCancel={event=>{event.preventDefault();finish(onContinue)}}
    onKeyDownCapture={event=>{
      if(event.key!=='Escape')return
      event.preventDefault();event.stopPropagation();finish(onContinue)
    }}>
    <h2 id={title}>Сохранить изменения потока?</h2>
    <p id={description}>В форме есть несохранённые изменения.</p>
    <div className="unsavedFlowActions">
      <button type="button" className="primary" disabled={!canSave} onClick={()=>finish(onSave)}>{saveLabel}</button>
      <button type="button" onClick={()=>finish(onDiscard)}>Отбросить</button>
      <button type="button" ref={resume} onClick={()=>finish(onContinue)}>Продолжить редактирование</button>
    </div>
  </dialog>
}
