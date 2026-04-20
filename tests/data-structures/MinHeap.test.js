const MinHeap = require('../../src/data-structures/MinHeap');

describe('MinHeap', () => {
  let heap;

  beforeEach(() => {
    heap = new MinHeap();
  });

  describe('basic operations', () => {
    test('should create empty heap', () => {
      expect(heap.isEmpty()).toBe(true);
      expect(heap.size()).toBe(0);
      expect(heap.peek()).toBeNull();
    });

    test('should insert elements', () => {
      heap.insert({ id: 'a', value: 5 });
      expect(heap.isEmpty()).toBe(false);
      expect(heap.size()).toBe(1);
      expect(heap.peek()).toEqual({ id: 'a', value: 5 });
    });

    test('should maintain heap property on insertion', () => {
      heap.insert({ id: 'a', value: 10 });
      heap.insert({ id: 'b', value: 5 });
      heap.insert({ id: 'c', value: 3 });
      heap.insert({ id: 'd', value: 7 });

      expect(heap.peek()).toEqual({ id: 'c', value: 3 });
    });

    test('should extract minimum element', () => {
      heap.insert({ id: 'a', value: 10 });
      heap.insert({ id: 'b', value: 5 });
      heap.insert({ id: 'c', value: 3 });
      heap.insert({ id: 'd', value: 7 });

      expect(heap.extractMin()).toEqual({ id: 'c', value: 3 });
      expect(heap.size()).toBe(3);
      expect(heap.peek()).toEqual({ id: 'b', value: 5 });

      expect(heap.extractMin()).toEqual({ id: 'b', value: 5 });
      expect(heap.extractMin()).toEqual({ id: 'd', value: 7 });
      expect(heap.extractMin()).toEqual({ id: 'a', value: 10 });
      expect(heap.extractMin()).toBeNull();
    });

    test('should throw error when inserting duplicate id', () => {
      heap.insert({ id: 'a', value: 5 });
      expect(() => {
        heap.insert({ id: 'a', value: 10 });
      }).toThrow('Element with id a already exists');
    });

    test('should throw error when inserting invalid element', () => {
      expect(() => heap.insert({})).toThrow('Element must have id and value properties');
      expect(() => heap.insert({ id: 'a' })).toThrow('Element must have id and value properties');
      expect(() => heap.insert({ value: 5 })).toThrow('Element must have id and value properties');
    });
  });

  describe('update operations', () => {
    test('should update element value', () => {
      heap.insert({ id: 'a', value: 10 });
      heap.insert({ id: 'b', value: 5 });
      heap.insert({ id: 'c', value: 3 });

      heap.update('a', 1);
      expect(heap.peek()).toEqual({ id: 'a', value: 1 });

      heap.update('c', 8);
      expect(heap.peek()).toEqual({ id: 'a', value: 1 });

      // Verify order after updates
      expect(heap.extractMin()).toEqual({ id: 'a', value: 1 });
      expect(heap.extractMin()).toEqual({ id: 'b', value: 5 });
      expect(heap.extractMin()).toEqual({ id: 'c', value: 8 });
    });

    test('should throw error when updating non-existent element', () => {
      expect(() => heap.update('nonexistent', 10)).toThrow('Element with id nonexistent not found');
    });
  });

  describe('remove operations', () => {
    test('should remove element', () => {
      heap.insert({ id: 'a', value: 10 });
      heap.insert({ id: 'b', value: 5 });
      heap.insert({ id: 'c', value: 3 });
      heap.insert({ id: 'd', value: 7 });

      heap.remove('c'); // Remove minimum
      expect(heap.peek()).toEqual({ id: 'b', value: 5 });

      heap.remove('d'); // Remove middle element
      expect(heap.size()).toBe(2);
      expect(heap.peek()).toEqual({ id: 'b', value: 5 });

      heap.remove('b');
      expect(heap.peek()).toEqual({ id: 'a', value: 10 });

      heap.remove('a');
      expect(heap.isEmpty()).toBe(true);
    });

    test('should throw error when removing non-existent element', () => {
      expect(() => heap.remove('nonexistent')).toThrow('Element with id nonexistent not found');
    });
  });

  describe('get operations', () => {
    test('should get element by id', () => {
      heap.insert({ id: 'a', value: 10 });
      heap.insert({ id: 'b', value: 5 });

      expect(heap.get('a')).toEqual({ id: 'a', value: 10 });
      expect(heap.get('b')).toEqual({ id: 'b', value: 5 });
      expect(heap.get('c')).toBeNull();
    });

    test('should get all elements', () => {
      heap.insert({ id: 'a', value: 10 });
      heap.insert({ id: 'b', value: 5 });
      heap.insert({ id: 'c', value: 3 });

      const all = heap.getAll();
      expect(all).toHaveLength(3);
      expect(all).toContainEqual({ id: 'a', value: 10 });
      expect(all).toContainEqual({ id: 'b', value: 5 });
      expect(all).toContainEqual({ id: 'c', value: 3 });
    });
  });

  describe('clear operations', () => {
    test('should clear heap', () => {
      heap.insert({ id: 'a', value: 10 });
      heap.insert({ id: 'b', value: 5 });

      heap.clear();
      expect(heap.isEmpty()).toBe(true);
      expect(heap.size()).toBe(0);
      expect(heap.peek()).toBeNull();
    });
  });

  describe('edge cases', () => {
    test('should handle single element heap', () => {
      heap.insert({ id: 'a', value: 5 });

      expect(heap.peek()).toEqual({ id: 'a', value: 5 });
      expect(heap.extractMin()).toEqual({ id: 'a', value: 5 });
      expect(heap.isEmpty()).toBe(true);

      heap.insert({ id: 'b', value: 3 });
      heap.update('b', 7);
      expect(heap.get('b')).toEqual({ id: 'b', value: 7 });

      heap.remove('b');
      expect(heap.isEmpty()).toBe(true);
    });

    test('should handle large number of elements', () => {
      const count = 100;
      for (let i = 0; i < count; i++) {
        heap.insert({ id: `id${i}`, value: Math.floor(Math.random() * 1000) });
      }

      expect(heap.size()).toBe(count);

      let prev = -Infinity;
      for (let i = 0; i < count; i++) {
        const min = heap.extractMin();
        expect(min.value).toBeGreaterThanOrEqual(prev);
        prev = min.value;
      }

      expect(heap.isEmpty()).toBe(true);
    });

    test('should handle duplicate values', () => {
      heap.insert({ id: 'a', value: 5 });
      heap.insert({ id: 'b', value: 5 });
      heap.insert({ id: 'c', value: 5 });

      expect(heap.size()).toBe(3);

      // All have same value, extraction order may vary
      const ids = new Set();
      for (let i = 0; i < 3; i++) {
        const min = heap.extractMin();
        ids.add(min.id);
      }

      expect(ids).toEqual(new Set(['a', 'b', 'c']));
    });
  });
});