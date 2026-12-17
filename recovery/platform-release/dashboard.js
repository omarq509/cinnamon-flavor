  function viewReleases(){
    const message=n("p","","subtle");
    message.setAttribute("role","status");
    let busy=false;
    function launch(label,target,style=""){
      return button(label,async()=>{
        if(busy||!data.admin)return;
        busy=true;
        message.textContent="جارٍ التحقق من صلاحية الدخول…";
        let stage="جلسة المدير";try{
          const token=(await client.auth.getSession()).data.session?.access_token;
          if(!token)throw Error();
          stage="اتصال اللوحة";const res=await window.fetch("/api/preview-pass",{method:"POST",redirect:"error",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify({target})});
          if(!res.ok){message.textContent="تعذر الدخول للمعاينة · "+res.status+" · "+(({401:"حدّث جلسة الدخول",403:"تحقق من صلاحية المدير",502:"تعذر التحقق من المنصة",503:"تعذر تجهيز رابط الدخول",422:"تعذر التحقق من مصدر الطلب"})[res.status]||"حاول مرة أخرى");return}
          stage="استجابة الخادم";const {proof}=await res.json();
          if(!proof)throw Error();
          stage="فتح الصفحة";const form=n("form"),value=n("input");
          form.action="https://menulak-preview-v3.rgqr-42.workers.dev/session";
          form.method="post";
          value.type="hidden";value.name="proof";value.value=proof;
          form.append(value);document.body.append(form);form.submit();form.remove();
          message.textContent="";
        }catch(err){message.textContent="تعذر فتح المعاينة · "+stage+" ("+err.name+")"}
        finally{busy=false}
      },style)
    }
    const rows=data.stores.map(s=>{
      const slot=data.templateStock?.assignments?.[s.id]?.slot;
      return [s.name,slot?"cinnamon-"+String(slot).padStart(2,"0"): "غير مسجّل",s.legacy?"مستقل":usesSharedMenu(s)?"مشترك":"غير مؤكد",statusPill(s)]
    });
    return group("div","",heading("إدارة الإصدارات","للمدير فقط · فتح المعاينة لا يغيّر مواقع العملاء."),
      section("معاينة v3",group("div","tools",launch("فتح المعاينة","menu","primary"),launch("لوحة المنشأة","store"),launch("لوحة الفرع","branch"),launch("الطلبات","orders"),launch("لوحة منيو لك","platform")),message),
      section("اختبار التحديث والرجوع",n("p","جرّب اعتماد إصدار أو إلغاء تحديث أو الرجوع عنه على منشآت وهمية فقط. لا يوجد نشر للعملاء من هذه الصفحة.","subtle"),launch("إدارة الإصدارات التجريبية","releases","primary")),
      section("منشآتك الحالية",n("p","حالة المنشأة وتخصيص القالب من سجلات المنصة. سجل إصدارات البرنامج لكل منشأة غير موثّق بعد.","subtle"),
      rows.length?table(["المنشأة","خانة القالب","التشغيل","حالة المنشأة"],rows):empty("لا توجد منشآت.")));
  }
