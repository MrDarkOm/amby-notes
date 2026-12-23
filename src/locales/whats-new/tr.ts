import type { WhatsNewTexts } from "./types"

const texts: WhatsNewTexts = {
  "0.1.10": {
    summary:
      "Eklenti mağazası, 11 yeni dil ve yenilenmiş görünüm. Amby büyük kasalarda da daha hızlı.",
    notice: {
      title: "Yaratıcı stüdyo artık ayrı bir eklenti.",
      text: "Bir kez indirmeniz yeterli. Dosyalarınız hâlâ kasada.",
    },
    plugins: {
      title: "Mağazadan eklentiler",
      text: [
        "Resmî eklentiler ve topluluk eklentileri tek tıklamayla kurulur ve otomatik güncellenebilir. Kendi eklentinizi ZIP dosyasından veya GitHub’dan da ekleyebilirsiniz.",
        "Bir sorun çıkarsa güvenli mod eklentileri kaldırmadan kapatır.",
      ],
    },
    themes: {
      title: "Yeni görünüm",
      text: "Renkler daha sakin, tema düzenleyicisi 18 ana renk sunuyor.",
    },
    languages: {
      title: "11 dil daha",
    },
    groups: [
      {
        title: "Yazma ve veritabanları",
        items: [
          "Bugünün tarihini eklemek için `/` → “Tarih”, vurgulamak için `==metin==` yazın.",
          "Görev panosu: durum, atanan kişi, etiketler ve bağımlılıklar.",
          "Veritabanı sayfaları pencerenin tam genişliğinde açılır.",
        ],
      },
      {
        title: "Arayüz",
        items: [
          "Yer imleri ve dosyalar tek alanda; bölümlerin yerini değiştirebilir veya bölümleri gizleyebilirsiniz.",
          "Orta tıklama bir dosyayı, bağlantıyı veya etiketi yeni sekmede açar.",
          "Ayarlardaki arama, yazım hatası olsa bile aradığınızı bulur.",
        ],
      },
      {
        title: "Komut satırı ve yapay zekâ",
        items: [
          "İngilizce ve Rusça yardım, anlaşılır hatalar ve tamamlama.",
          "Yapay zekâ, değişiklikten önce tam olarak neyin değişeceğini gösterir.",
        ],
      },
      {
        title: "Düzeltmeler",
        items: [
          "Windows: kısayollar her klavye düzeninde çalışır, dosya kısa süre kilitliyse kaydetme yeniden denenir.",
          "Geri alma; taşıma, yeniden adlandırma ve silme işlemlerini geri getirir, sonradan oluşan dosyalara dokunmaz.",
          "Yalnızca fareyle yapılan değişiklikler her zaman dosyaya yazılır.",
        ],
      },
    ],
  },
  "0.1.9": {
    summary:
      "Notlar sayfalara bölünebilir. Yaratıcı stüdyoya bölüm panosu, sahneler ve adla anmalar geldi. Yapay zekâ, onayladığınız ve geri alabildiğiniz kartlarla değişiklik önerir.",
  },
  "0.1.8": {
    summary:
      "Yaratıcı stüdyo baştan kuruldu: her kasa için bir klasör, hikâyelere bağlı karakterler ve yerler, kilit olaylar ve kurgu çizgileriyle ayakta duran bir olay örgüsü.",
  },
}

export default texts
