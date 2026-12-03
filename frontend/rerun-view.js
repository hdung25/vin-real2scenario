(function () {
  let key='',generation=0;
  window.VinRerun = {
    async open(id) {
      if (!id || id===key) return;
      key=id;
      const token=++generation;
      const host=document.getElementById('rerunHost');
      const status=document.getElementById('rerunStatus');
      document.getElementById('rerunDownload').removeAttribute('href');
      document.getElementById('rerunExternal').removeAttribute('href');
      host.replaceChildren();status.textContent='Đang kiểm tra bản ghi Rerun…';
      try {
        const base=`/media/${encodeURIComponent(id)}/`;
        const response=await fetch(base+'rerun-manifest.json',{cache:'no-cache'});
        if(!response.ok)throw new Error('Chưa có bản ghi Rerun cho video này.');
        const manifest=await response.json();
        if(token!==generation)return;
        const recording=new URL(base+manifest.recording,location.origin).href;
        const url=`https://app.rerun.io/version/${encodeURIComponent(manifest.viewer_version)}/?url=${encodeURIComponent(recording)}&theme=light`;
        const frame=document.createElement('iframe');
        frame.title=`Rerun · ${id}`;frame.allow='fullscreen';frame.allowFullscreen=true;frame.src=url;
        host.append(frame);
        document.getElementById('rerunExternal').href=url;
        document.getElementById('rerunDownload').href=recording;
        status.textContent=`${manifest.frames} khung hình · ${manifest.fps} fps · Rerun ${manifest.viewer_version}` + (id==='hanoi_city'?' · Ca kiểm tra xe cắt ngang #100: 16,37 giây':' · Chọn mốc thời gian trong thanh phát Rerun để đối chiếu');
      } catch(error) {
        if(token!==generation)return;
        key='';status.textContent=error.message;
      }
    },
    suspend() {
      // Removing the iframe releases the additional GPU context and stops its playback.
      generation++;key='';document.getElementById('rerunHost').replaceChildren();
    },
  };
})();
