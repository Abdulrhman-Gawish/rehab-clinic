// سابقة الأعمال: صفحات المالك. نفس صفحات آراء العملاء (pages/ClientReviews.tsx)، فالنصوص تبدأ من نصوص الآراء وتغيّر
// المختلف فقط؛ وللعمل فئة أيضًا.
import { reviewsAr } from './reviews.ar';
import type { worksEn } from './works.en';

const r = reviewsAr.reviews;

export const worksAr: typeof worksEn = {
  works: {
    ...r,
    title: 'سابقة الأعمال',
    subtitle: 'الحالات التي يعرضها المركز على الموقع في "سابقة أعمالنا": فيديوهات وصور ووصف.',
    add: 'إضافة عمل',
    count: (n: string) => `${n} عمل`,
    searchPh: 'ابحث بالعنوان أو الوصف أو كلمة مفتاحية',
    typeFilter: 'النوع',
    empty: 'لا توجد أعمال بعد.',
    emptyHint: 'أضف أول عمل.',
    col: { ...r.col, client: 'العمل', review: 'الوصف' },
    publishedDone: 'تم نشر العمل.',
    unpublishedDone: 'تم إلغاء نشر العمل.',
    viewTitle: (name: string) => name,
    newTitle: 'إضافة عمل سابق',
    newSubtitle: 'اختر النوع، ثم أضف العنوان والفئة والوصف.',
    editTitle: 'تعديل العمل',
    typeLabel: 'النوع',
    clientLabel: 'العنوان',
    clientPh: 'ما يعرضه العمل، مثل: إعادة تأهيل حالات الرباط الصليبي',
    contentLabel: 'الوصف',
    contentPh: 'ما تم مع الحالة وكيف تحسّن المريض…',
    contentVideoHint: 'اختياري للفيديو: وصف قصير.',
    contentVideoPh: 'وصف قصير للفيديو…',
    keywordsHint: (n: string, max: string) => `${n} من ${max}. تساعدك في البحث عن الأعمال وتصنيفها.`,
    publishHint: 'الأعمال المنشورة تظهر على الموقع في "سابقة أعمالنا": النص والصور والفيديو. ملفات PDF تبقى خاصة.',
    create: 'إضافة العمل',
    added: 'تمت إضافة العمل.',
    saved: 'تم حفظ العمل.',
    deleted: 'تم حذف العمل.',
    deleteTitle: 'حذف هذا العمل؟',
    confirmDelete: (name: string) => `سيختفي "${name}" ومرفقاته نهائيًا.`,
    leaveText: 'ستفقد التعديلات التي أجريتها على هذا العمل.',
    categoryLabel: 'الفئة',
    categoryPh: 'اختر الفئة',
    allCategories: 'كل الفئات',
    errors: {
      ...r.errors,
      clientName: 'اكتب العنوان (من 2 إلى 120 حرفًا).',
      content: 'اكتب الوصف.',
      category: 'اختر الفئة.',
      tooMany: (max: string) => `الحد الأقصى ${max} مرفقات للعمل الواحد.`,
      video: 'أضف الفيديو.',
      videoNeedsType: 'لإضافة فيديو، اختر النوع "فيديو".',
      oneVideo: 'للعمل فيديو واحد فقط: استبدل الفيديو الحالي بدلًا من ذلك.',
    },
  },
};
