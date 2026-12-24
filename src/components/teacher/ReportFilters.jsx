export default function ReportFilters({ books, bookFilter, onBookFilterChange }) {
  return (
    <div className="flex flex-wrap items-center gap-3 mb-6">
      <div className="flex items-center gap-2">
        <label className="text-xs text-gray-500 font-medium">Book</label>
        <select
          value={bookFilter || ''}
          onChange={e => onBookFilterChange(e.target.value || null)}
          className="text-sm border border-gray-200 rounded-lg px-3 py-1.5 bg-white text-gray-700 focus:outline-none focus:ring-1 focus:ring-gray-300"
        >
          <option value="">Each student's current book</option>
          {books.map(b => (
            <option key={b.id} value={b.id}>{b.title}</option>
          ))}
        </select>
      </div>

      {bookFilter && (
        <button
          onClick={() => onBookFilterChange(null)}
          className="text-xs text-gray-400 hover:text-gray-600 underline"
        >
          Clear
        </button>
      )}
    </div>
  );
}
